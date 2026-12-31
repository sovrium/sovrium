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
  TOMORROW,
  at,
  change,
  expectRecord,
  expectRefused,
  listUnder,
  newNetwork,
  openPage,
  plannedPost,
  press,
  pressOnPage,
  useNursery,
} from './marrowfern'
import type { Nursery } from './marrowfern'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the social-media template: publish what is due today
 *
 * Source: docs/user-stories/template-apps/social-media/stories.md (US-TEMPLATE-SOCIAL-MEDIA-005),
 * the fourth core job: read, copy, publish by hand, tick.
 */

/** APP-TEMPLATE-SOCIAL-MEDIA-023 */
async function expectNotTickedYet(nursery: Nursery, page: Page): Promise<void> {
  const { title, versions } = await plannedPost(nursery, at(TODAY, '07:00'))
  await openPage(page, nursery, '/')
  await expect(listUnder(page, LATE).filter({ hasText: title })).toContainText('7:00')
  await expect(listUnder(page, 'Today').filter({ hasText: title })).toHaveCount(0)
  await openPage(page, nursery, `/publish/${versions[0]}`)
  await expect(page.getByText(/not ticked yet\. Is it out\?/)).toBeVisible()
  await expect(page.getByText(/not sent|not published|failed|missed/i)).toHaveCount(0)
}

/** APP-TEMPLATE-SOCIAL-MEDIA-024 */
async function expectNightHours(nursery: Nursery, page: Page): Promise<void> {
  const early = await plannedPost(nursery, at(TOMORROW, '00:10'))
  const last = await plannedPost(nursery, at(TODAY, '23:50'))
  await openPage(page, nursery, '/')
  await expect(listUnder(page, 'Today').filter({ hasText: last.title })).toHaveCount(1)
  await expect(listUnder(page, 'Tomorrow').filter({ hasText: early.title })).toHaveCount(1)
  await expect(listUnder(page, 'Today').filter({ hasText: early.title })).toHaveCount(0)
}

/** APP-TEMPLATE-SOCIAL-MEDIA-025 */
async function expectCopied(nursery: Nursery, page: Page): Promise<void> {
  const text = 'The gate opens at nine.\n\nTea until eleven.'
  const { versions } = await plannedPost(nursery, at(TODAY, '17:00'), { text })
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await openPage(page, nursery, `/publish/${versions[0]}`)
  await page.getByRole('button', { name: /copy/i }).first().click()
  await expect
    .poll(async () => (await page.evaluate(() => navigator.clipboard.readText())).trim())
    .toBe(text)
}

/** APP-TEMPLATE-SOCIAL-MEDIA-026 */
async function expectOnlyHerTick(nursery: Nursery): Promise<void> {
  const { id, versions } = await plannedPost(nursery, at(TODAY, '07:30'))
  await expectRefused(nursery, id, { state: 'Published' }, /when you say it is out/i)
  await press(nursery, ['versions', versions[0]!], 'out')
  await expectRecord(nursery, ['posts', id], { state: 'Published' })
}

/** APP-TEMPLATE-SOCIAL-MEDIA-027 */
async function expectTickTakenBack(nursery: Nursery, page: Page): Promise<void> {
  const { id, versions } = await plannedPost(nursery, at(TODAY, '15:00'))
  await press(nursery, ['versions', versions[0]!], 'out')
  await expectRecord(nursery, ['posts', id], { state: 'Published' })
  await openPage(page, nursery, `/publish/${versions[0]}`)
  await pressOnPage(page, 'Not out after all')
  await expectRecord(nursery, ['posts', id], { state: 'Planned', published_on: null })
  await expectRecord(nursery, ['versions', versions[0]!], { state: 'To publish' })
}

/** APP-TEMPLATE-SOCIAL-MEDIA-028 */
async function expectNotOnThisNetwork(nursery: Nursery): Promise<void> {
  const networks = [await newNetwork(nursery), await newNetwork(nursery)]
  const two = await plannedPost(nursery, at(TODAY, '16:00'), { networks })
  const one = await plannedPost(nursery, at(TODAY, '16:30'))
  await press(nursery, ['versions', two.versions[0]!], 'skip')
  await press(nursery, ['versions', two.versions[1]!], 'out')
  await expectRecord(nursery, ['posts', two.id], { state: 'Published' })
  await press(nursery, ['versions', one.versions[0]!], 'skip')
  await expectRecord(nursery, ['posts', one.id], { state: 'Cancelled', published_on: null })
}

/** APP-TEMPLATE-SOCIAL-MEDIA-059 */
async function expectNetworkWantedAfterAll(nursery: Nursery, page: Page): Promise<void> {
  const { id, title, versions } = await plannedPost(nursery, at(TODAY, '16:45'))
  await press(nursery, ['versions', versions[0]!], 'skip')
  await expectRecord(nursery, ['posts', id], { state: 'Cancelled' })
  await expectRefused(nursery, id, { state: 'Planned' }, /at least one network first/i)
  await openPage(page, nursery, `/publish/${versions[0]}`)
  await pressOnPage(page, 'Take this network back')
  await expectRecord(nursery, ['versions', versions[0]!], { state: 'To publish' })
  const planned = await change(nursery, ['posts', id], { state: 'Planned' })
  expect(planned.status(), await planned.text()).toBe(200)
  await openPage(page, nursery, '/')
  await expect(listUnder(page, 'Today').filter({ hasText: title })).toHaveCount(1)
}

eachDialect('US-TEMPLATE-SOCIAL-MEDIA-005: Publish what is due today', (engine) => {
  const nursery = useNursery({ engine })

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-023: a post whose hour has passed is not ticked yet, which is all the app says about it',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a post planned for this morning at seven
      // WHEN: Ines opens To publish, then the post
      // THEN: it is under Not ticked yet, the page asks whether it is out, and nothing says that it was not sent
      await expectNotTickedYet(nursery(), page)
    }
  )

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-024: a post planned just after midnight waits under its own day, and the last one of the day under that day',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: one post at ten past midnight tomorrow, one at ten to midnight today
      // WHEN: Ines opens To publish
      // THEN: the first is under Tomorrow and the second under Today
      await expectNightHours(nursery(), page)
    }
  )

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-025: the words of a network are copied in one press, as they will be read there',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a post of today, on one network
      // WHEN: Ines presses the copy button of its page
      // THEN: what she can paste is the text, line for line
      await expectCopied(nursery(), page)
    }
  )

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-026: only her tick makes a post published',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: a planned post
      // WHEN: Ines writes Published on the post itself, then ticks its network
      // THEN: the first is refused in words, and the second publishes it
      await expectOnlyHerTick(nursery())
    }
  )

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-027: a tick given by mistake is taken back, and the post waits again',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a post published by its only tick
      // WHEN: Ines presses Not out after all
      // THEN: the post is planned again, on no published day
      await expectTickTakenBack(nursery(), page)
    }
  )

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-028: a network she decides against no longer holds the post back, and with none left the post is cancelled',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: a post on two networks, and a post on one
      // WHEN: Ines presses Not on this network on one of the two, ticks the other, and presses it on the only one of the second post
      // THEN: the first post is published, and the second cancelled, never published
      await expectNotOnThisNetwork(nursery())
    }
  )

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-059: a network left out is taken back, and a post with none left is planned again only once it has one',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a post cancelled because its only network was left out
      // WHEN: Ines plans it again, then presses Take this network back and plans it once more
      // THEN: the first is refused in words, and after the second the post waits under Today
      await expectNetworkWantedAfterAll(nursery(), page)
    }
  )

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-PUBLISH-WHAT-IS-DUE-TODAY-REGRESSION: Publish what is due today',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-SOCIAL-MEDIA-023: a post whose hour has passed is not ticked yet, which is all the app says about it', async () => {
        await expectNotTickedYet(nursery(), page)
      })

      await test.step('APP-TEMPLATE-SOCIAL-MEDIA-024: a post planned just after midnight waits under its own day, and the last one of the day under that day', async () => {
        await expectNightHours(nursery(), page)
      })

      await test.step('APP-TEMPLATE-SOCIAL-MEDIA-025: the words of a network are copied in one press, as they will be read there', async () => {
        await expectCopied(nursery(), page)
      })

      await test.step('APP-TEMPLATE-SOCIAL-MEDIA-026: only her tick makes a post published', async () => {
        await expectOnlyHerTick(nursery())
      })

      await test.step('APP-TEMPLATE-SOCIAL-MEDIA-027: a tick given by mistake is taken back, and the post waits again', async () => {
        await expectTickTakenBack(nursery(), page)
      })

      await test.step('APP-TEMPLATE-SOCIAL-MEDIA-028: a network she decides against no longer holds the post back, and with none left the post is cancelled', async () => {
        await expectNotOnThisNetwork(nursery())
      })

      await test.step('APP-TEMPLATE-SOCIAL-MEDIA-059: a network left out is taken back, and a post with none left is planned again only once it has one', async () => {
        await expectNetworkWantedAfterAll(nursery(), page)
      })
    }
  )
})
