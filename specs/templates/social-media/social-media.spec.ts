/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { eachDialect } from '@/specs/fixtures/dialect-parameterize'
import { expect, test } from '@/specs/fixtures/hermetic'
import {
  LATE,
  TODAY,
  WITHOUT_FIGURES,
  WITH_FIGURES,
  change,
  expectRecord,
  fieldsOf,
  listUnder,
  openPage,
  press,
  pressOnPage,
  useNursery,
  versionsOf,
  where,
} from './marrowfern'
import type { Nursery } from './marrowfern'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the social-media template: the storyline
 *
 * Source: docs/user-stories/template-apps/social-media/stories.md (US-TEMPLATE-SOCIAL-MEDIA-001),
 * the storyline, one walk through the demo from what is due today to what worked.
 */

/** The version of a demo post on one network. */
async function demoVersion(nursery: Nursery, title: string, network: string): Promise<string> {
  const [post] = await where(nursery, 'posts', ['title', title])
  const [on] = await where(nursery, 'networks', ['name', network])
  const versions = await versionsOf(nursery, post!.id)
  const found = versions.find(({ fields }) => String(fields['network']) === on!.id)
  return found!.id
}

const FERNS = 'The first ferns are ready'

/** APP-TEMPLATE-SOCIAL-MEDIA-001 */
async function expectToPublish(nursery: Nursery, page: Page): Promise<void> {
  await openPage(page, nursery, '/')
  await expect(page.getByRole('heading', { level: 1, name: 'To publish' })).toBeVisible()
  const late = listUnder(page, LATE)
  await expect(late).toHaveCount(1)
  await expect(late).toContainText('Potting day')
  await expect(late).toContainText('Photo network')
  const today = listUnder(page, 'Today')
  await expect(today).toHaveCount(3)
  await expect(today.nth(0)).toContainText(FERNS)
  await expect(today.nth(1)).toContainText(FERNS)
  await expect(today.nth(2)).toContainText('Saturday, the gate opens at nine')
  await expect(listUnder(page, 'Tomorrow')).toContainText(['Watering in March'])
  await expect(page.getByText(/not sent|failed/i)).toHaveCount(0)
}

/** APP-TEMPLATE-SOCIAL-MEDIA-002 */
async function expectReadyForOneNetwork(nursery: Nursery, page: Page): Promise<void> {
  await openPage(page, nursery, '/')
  await listUnder(page, 'Today').filter({ hasText: 'Photo network' }).getByText(FERNS).click()
  await expect(page).toHaveURL(/\/publish\/\d+$/)
  await expect(page.getByRole('heading', { name: 'Photo network' })).toBeVisible()
  await expect(page.getByText('taller than last year by a hand').first()).toBeVisible()
  for (const file of ['fern-1', 'fern-2']) {
    await expect(
      page.locator(`main [src*="${file}"], main a[href*="${file}"]`).first()
    ).toBeVisible()
  }
  await expect(page.getByRole('link', { name: 'Open the network' })).toHaveAttribute(
    'href',
    'https://photos.example/marrowfern'
  )
}

/** APP-TEMPLATE-SOCIAL-MEDIA-003 */
async function expectOneNetworkTicked(nursery: Nursery, page: Page): Promise<void> {
  const version = await demoVersion(nursery, FERNS, 'Photo network')
  await openPage(page, nursery, `/publish/${version}`)
  await pressOnPage(page, 'It is out')
  await expectRecord(nursery, ['versions', version], { state: 'Published' })
  await openPage(page, nursery, '/')
  const left = listUnder(page, 'Today').filter({ hasText: FERNS })
  await expect(left).toHaveCount(1)
  await expect(left).toContainText('Work network')
  const [post] = await where(nursery, 'posts', ['title', FERNS])
  expect(post!.fields).toMatchObject({ state: 'Planned' })
  await press(nursery, ['versions', version], 'not_out')
}

/** APP-TEMPLATE-SOCIAL-MEDIA-004 */
async function expectPublished(nursery: Nursery, page: Page): Promise<void> {
  const [post] = await where(nursery, 'posts', ['title', FERNS])
  const versions = await versionsOf(nursery, post!.id)
  for (const { id } of versions) await press(nursery, ['versions', id], 'out')
  await expectRecord(nursery, ['posts', post!.id], { state: 'Published' })
  const { published_on } = await fieldsOf(nursery, 'posts', post!.id)
  expect(String(published_on)).toContain(TODAY)
  await openPage(page, nursery, '/')
  await expect(listUnder(page, 'Today')).toHaveCount(1)
  await expect(page.getByRole('main').getByText(FERNS)).toHaveCount(0)
  for (const { id } of versions) await press(nursery, ['versions', id], 'not_out')
  await expectRecord(nursery, ['posts', post!.id], { state: 'Planned', published_on: null })
}

/** APP-TEMPLATE-SOCIAL-MEDIA-005 */
async function expectFiguresTyped(nursery: Nursery, page: Page): Promise<void> {
  const version = await demoVersion(nursery, 'What the frost did', 'Work network')
  await openPage(page, nursery, '/results')
  await expect(listUnder(page, WITHOUT_FIGURES)).toContainText(['What the frost did'])
  await openPage(page, nursery, `/publish/${version}`)
  await page.getByLabel('Likes').fill('64')
  await page.getByLabel('Comments').fill('11')
  await pressOnPage(page, 'Save the figures')
  await openPage(page, nursery, '/results')
  const row = listUnder(page, WITH_FIGURES).filter({ hasText: 'What the frost did' })
  await expect(row).toContainText('64')
  await expect(row).toContainText('11')
  await change(nursery, ['versions', version], { likes: null, comments: null })
}

eachDialect('US-TEMPLATE-SOCIAL-MEDIA-001: Social media', (engine) => {
  const nursery = useNursery({ engine })

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-001: To publish opens on what is late, then what goes out today, then tomorrow, each in the order of the hours',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the demo, on a Thursday at half past eight in the morning
      // WHEN: Ines opens the app
      // THEN: one post of yesterday waits for its tick, three go out today, one tomorrow, and nothing says that a post was not sent
      await expectToPublish(nursery(), page)
    }
  )

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-002: a post of today shows its words and its pictures for one network, with the way to that network',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a post of today, on two networks
      // WHEN: Ines opens it for the photo network
      // THEN: the words, the pictures and the address of her page there are on the page
      await expectReadyForOneNetwork(nursery(), page)
    }
  )

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-003: once she says that it is out, that network is ticked and the other still waits',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a post of today, on two networks
      // WHEN: Ines presses It is out on the page of the first
      // THEN: it leaves the list of today, the second stays, and the post is not published yet
      await expectOneNetworkTicked(nursery(), page)
    }
  )

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-004: when the last network is ticked the post is published, and To publish holds it no more',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a post of today, on two networks
      // WHEN: Ines ticks both
      // THEN: the post is published on that day, and is on no list of the page
      await expectPublished(nursery(), page)
    }
  )

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-005: later she types what the network shows, and the post joins those she compares',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a published post with no figure
      // WHEN: Ines types two figures on its page
      // THEN: What worked lists it with them, among the others
      await expectFiguresTyped(nursery(), page)
    }
  )

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-STORYLINE-REGRESSION: Social media',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-SOCIAL-MEDIA-001: To publish opens on what is late, then what goes out today, then tomorrow, each in the order of the hours', async () => {
        await expectToPublish(nursery(), page)
      })

      await test.step('APP-TEMPLATE-SOCIAL-MEDIA-002: a post of today shows its words and its pictures for one network, with the way to that network', async () => {
        await expectReadyForOneNetwork(nursery(), page)
      })

      await test.step('APP-TEMPLATE-SOCIAL-MEDIA-003: once she says that it is out, that network is ticked and the other still waits', async () => {
        await expectOneNetworkTicked(nursery(), page)
      })

      await test.step('APP-TEMPLATE-SOCIAL-MEDIA-004: when the last network is ticked the post is published, and To publish holds it no more', async () => {
        await expectPublished(nursery(), page)
      })

      await test.step('APP-TEMPLATE-SOCIAL-MEDIA-005: later she types what the network shows, and the post joins those she compares', async () => {
        await expectFiguresTyped(nursery(), page)
      })
    }
  )
})
