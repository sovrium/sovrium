/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { eachDialect } from '@/specs/fixtures/dialect-parameterize'
import { expect, test } from '@/specs/fixtures/hermetic'
import { LATE, named, newNetwork, openPage, useNursery, versionsOf, where } from './marrowfern'
import type { Nursery } from './marrowfern'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the social-media template: bring in my posts
 *
 * Source: docs/user-stories/template-apps/social-media/stories.md (US-TEMPLATE-SOCIAL-MEDIA-011),
 * a calendar and a history from files she exported herself.
 */

/** Bring posts in from a file, as the Import button does. */
async function bringIn(
  { ines }: Nursery,
  rows: readonly Readonly<Record<string, string>>[]
): Promise<void> {
  const response = await ines.post('/api/tables/posts/records/import', {
    data: { records: rows.map((fields) => ({ fields })), strategy: 'match' },
  })
  expect(response.status(), await response.text()).toBe(200)
  expect(await response.json()).toMatchObject({ created: rows.length })
}

/** The post brought in with that text, once the app has finished with it. */
async function arrived(
  nursery: Nursery,
  text: string
): Promise<{ readonly id: string; readonly fields: Readonly<Record<string, unknown>> }> {
  const posts = () => where(nursery, 'posts', ['text', text])
  await expect
    .poll(async () => String((await posts())[0]?.fields['title'] ?? ''), { timeout: 20_000 })
    .not.toBe('')
  return (await posts())[0]!
}

/** APP-TEMPLATE-SOCIAL-MEDIA-048 */
async function expectPostsBroughtIn(nursery: Nursery, page: Page): Promise<void> {
  const [first, second, network] = [named('Moss'), named('Lichen'), named('Old notice board')]
  await openPage(page, nursery, '/posts')
  await page.getByRole('button', { name: 'Bring in posts' }).click()
  const dialog = page.getByRole('dialog')
  const csv = [
    // The words another tool uses: the app's own list says what each one is
    'Caption,Publish date,Publish time,Channels',
    `${first},2027-03-29,09:30,${network}`,
    `${second},2027-03-19,,${network}`,
  ].join('\n')
  await dialog.locator('input[type=file]').setInputFiles({
    name: 'calendar.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(csv),
  })
  const go = dialog.getByRole('button', { name: /^(continue|next|import)/i }).last()
  await expect(dialog.getByText(first).first()).toBeVisible()
  await go.click()
  await expect(async () => {
    if (await go.isVisible()) await go.click()
    expect(await where(nursery, 'posts', ['text', first])).toHaveLength(1)
  }).toPass({ timeout: 20_000 })
  const hourOf = async (text: string) => {
    const { planned_for } = (await arrived(nursery, text)).fields
    return planned_for === null ? null : new Date(String(planned_for)).toISOString()
  }
  await expect.poll(() => hourOf(first), { timeout: 20_000 }).toBe('2027-03-29T07:30:00.000Z')
  await expect.poll(() => hourOf(second), { timeout: 20_000 }).toBe('2027-03-19T09:00:00.000Z')
  for (const text of [first, second]) {
    expect((await arrived(nursery, text)).fields).toMatchObject({ state: 'On hold' })
  }
  await openPage(page, nursery, '/')
  await expect(page.getByRole('heading', { name: 'Tomorrow' })).toBeVisible()
  await expect(page.getByText(second)).toHaveCount(0)
}

/** APP-TEMPLATE-SOCIAL-MEDIA-049 */
async function expectSeveralNetworks(nursery: Nursery): Promise<void> {
  const [photo, work, text] = [named('Photo shelf'), named('Work shelf'), named('Two of them')]
  const networks = [
    await newNetwork(nursery, { name: photo }),
    await newNetwork(nursery, { name: work }),
  ]
  await bringIn(nursery, [{ text, networks: `${photo}, ${work}` }])
  const { id } = await arrived(nursery, text)
  expect(await where(nursery, 'networks', ['name', `${photo}, ${work}`])).toEqual([])
  await expect
    .poll(async () => (await versionsOf(nursery, id)).length, { timeout: 20_000 })
    .toBe(networks.length)
}

/** APP-TEMPLATE-SOCIAL-MEDIA-050 */
async function expectHistoryBroughtIn(nursery: Nursery, page: Page): Promise<void> {
  const text = named('Repotting in five steps')
  const name = named('Work bench')
  await newNetwork(nursery, { name })
  await bringIn(nursery, [
    {
      text,
      state: 'Published',
      published_on: '2027-03-10 09:30',
      planned_for: '2027-03-10 09:30',
      networks: name,
      address: 'https://work.example/posts/1',
    },
  ])
  const { id, fields } = await arrived(nursery, text)
  expect(fields).toMatchObject({ state: 'Published' })
  expect(String(fields['published_on'])).toContain('2027-03-10')
  await expect
    .poll(async () => (await versionsOf(nursery, id))[0]?.fields, { timeout: 20_000 })
    .toMatchObject({ state: 'Published', address: 'https://work.example/posts/1' })
  await openPage(page, nursery, '/')
  await expect(page.getByRole('heading', { name: LATE })).toBeVisible()
  await expect(page.getByText(text)).toHaveCount(0)
}

/** APP-TEMPLATE-SOCIAL-MEDIA-051 */
async function expectNeverPlannedByFile(nursery: Nursery): Promise<void> {
  const text = named('Already planned elsewhere')
  const response = await nursery.ines.post('/api/tables/posts/records/import', {
    data: {
      records: [{ fields: { text, state: 'Planned', planned_for: '2027-03-22 09:30' } }],
      strategy: 'match',
    },
  })
  expect(await response.text()).toMatch(/plan it from its page/i)
  expect(await where(nursery, 'posts', ['text', text])).toEqual([])
}

eachDialect('US-TEMPLATE-SOCIAL-MEDIA-011: Bring in my posts', (engine) => {
  const nursery = useNursery({ engine })

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-048: planned posts come in from a file, on hold, each at its day and its hour, and none is to publish',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a file with two posts, one a day after the clocks change, one with no hour
      // WHEN: Ines brings it in from the page of the posts
      // THEN: both are on hold, at half past nine and at ten on the clock of their day, and To publish holds neither
      await expectPostsBroughtIn(nursery(), page)
    }
  )

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-049: a post that names several networks in one cell comes in with a version for each',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: two networks, and a file whose cell names both
      // WHEN: Ines brings it in
      // THEN: the post is tied to the two, and no third one is added
      await expectSeveralNetworks(nursery())
    }
  )

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-050: a post the file says is out comes in published, with its address, and is never late',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a file with a post of last week and the address where it can be read
      // WHEN: Ines brings it in and opens To publish
      // THEN: it is published on that day, its version too, and Not ticked yet does not hold it
      await expectHistoryBroughtIn(nursery(), page)
    }
  )

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-051: a file cannot bring in a post as planned',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: a file whose post says Planned
      // WHEN: Ines brings it in
      // THEN: it is not kept as planned, and she is told to plan it from its page
      await expectNeverPlannedByFile(nursery())
    }
  )

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-BRING-IN-MY-POSTS-REGRESSION: Bring in my posts',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-SOCIAL-MEDIA-048: planned posts come in from a file, on hold, each at its day and its hour, and none is to publish', async () => {
        await expectPostsBroughtIn(nursery(), page)
      })

      await test.step('APP-TEMPLATE-SOCIAL-MEDIA-049: a post that names several networks in one cell comes in with a version for each', async () => {
        await expectSeveralNetworks(nursery())
      })

      await test.step('APP-TEMPLATE-SOCIAL-MEDIA-050: a post the file says is out comes in published, with its address, and is never late', async () => {
        await expectHistoryBroughtIn(nursery(), page)
      })

      await test.step('APP-TEMPLATE-SOCIAL-MEDIA-051: a file cannot bring in a post as planned', async () => {
        await expectNeverPlannedByFile(nursery())
      })
    }
  )
})
