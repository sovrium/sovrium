/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  TEO,
  change,
  expectRecord,
  fieldsOf,
  named,
  newNetwork,
  newPost,
  openPage,
  pressOnPage,
  useNursery,
  welcomeTeo,
  where,
} from './marrowfern'
import type { Nursery } from './marrowfern'
import type { Locator, Page } from '@playwright/test'

/**
 * E2E Tests for the social-media template: start from an empty app
 *
 * Source: docs/user-stories/template-apps/social-media/stories.md (US-TEMPLATE-SOCIAL-MEDIA-012),
 * the first day, without the demo.
 */

/** APP-TEMPLATE-SOCIAL-MEDIA-052 */
async function expectFirstSteps(nursery: Nursery, page: Page): Promise<void> {
  await openPage(page, nursery, '/')
  await expect(page.getByText('Nothing more to publish today.')).toBeVisible()
  const main = page.getByRole('main')
  await expect(main.getByRole('link', { name: 'Name my networks' })).toBeVisible()
  await main.getByRole('link', { name: 'Write a post' }).click()
  await expect(page).toHaveURL(/\/posts\/new$/)
}

/** APP-TEMPLATE-SOCIAL-MEDIA-053 */
async function expectEmptyPagesSpeak(nursery: Nursery, page: Page): Promise<void> {
  const said: Readonly<Record<string, RegExp>> = {
    '/ideas': /no idea yet/i,
    '/posts': /no post yet/i,
    '/results': /no figure yet/i,
    '/agreements': /nobody yet/i,
    '/networks': /no network yet/i,
  }
  for (const [path, words] of Object.entries(said)) {
    await openPage(page, nursery, path)
    await expect(page.getByText(words).first(), path).toBeVisible()
  }
}

/** APP-TEMPLATE-SOCIAL-MEDIA-054 */
async function expectNetworkNamed(nursery: Nursery, page: Page): Promise<void> {
  const name = named('Window of the bakery')
  await openPage(page, nursery, '/networks')
  await page.getByLabel('Name').first().fill(name)
  await page.getByLabel('Address of my page').first().fill('https://bakery.example/window')
  await page.getByLabel('Longest text').first().fill('200')
  await pressOnPage(page, 'Add this network')
  const [network] = await where(nursery, 'networks', ['name', name])
  expect(network!.fields).toMatchObject({ longest_text: 200 })
  const { versions } = await newPost(nursery, { networks: [network!.id] })
  expect(versions).toHaveLength(1)
}

/** APP-TEMPLATE-SOCIAL-MEDIA-055 */
async function expectClosed(nursery: Nursery, page: Page): Promise<void> {
  await page.context().clearCookies()
  await page.goto(`${nursery.url}/`)
  await expect(page).toHaveURL(/\/sign-in/)
  const response = await page.request.post(`${nursery.url}/api/auth/sign-up/email`, {
    data: { name: 'Passer-by', email: 'passer@lane.example', password: 'Passing-By-2026' },
  })
  expect(response.ok()).toBe(false)
}

/** Open the sheet of one line of the page's list, and wait until it can be changed. */
async function openSheet(page: Page, name: string): Promise<Locator> {
  await page.getByRole('main').getByText(name, { exact: true }).first().click()
  const sheet = page.getByRole('dialog')
  await expect(sheet.getByLabel('Name')).toHaveValue(name)
  await expect(sheet.getByLabel('Name')).toBeEnabled()
  return sheet
}

/** Change the name in an open sheet, and read it on the list. */
async function rename(page: Page, sheet: Locator, name: string): Promise<void> {
  await sheet.getByLabel('Name').fill(name)
  await sheet.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByRole('main').getByText(name, { exact: true }).first()).toBeVisible()
}

/** Delete what an open sheet shows: the app asks first, in words, and nothing goes before the answer. */
async function deleteFromSheet(page: Page, sheet: Locator, asked: string): Promise<void> {
  await sheet.getByRole('button', { name: 'Delete', exact: true }).click()
  const question = page.getByRole('alertdialog')
  await expect(question).toContainText(asked)
  const gone = page.waitForResponse((response) => response.request().method() === 'DELETE')
  await question.getByRole('button', { name: 'Delete', exact: true }).click()
  expect((await gone).ok()).toBe(true)
}

/** APP-TEMPLATE-SOCIAL-MEDIA-060 */
async function expectNetworkDeleted(nursery: Nursery, page: Page): Promise<void> {
  const [mistake, kept] = [named('Notice bord'), named('Village board')]
  const teo = await welcomeTeo(nursery)
  await newNetwork(nursery, { name: mistake })
  const network = await newNetwork(nursery, { name: kept })
  await newPost(nursery, { networks: [network] })
  await openPage(page, nursery, '/networks', TEO)
  const list = page.getByRole('main')

  // The one added by mistake goes, once he has said yes
  await deleteFromSheet(page, await openSheet(page, mistake), 'Delete this network?')
  await expect(list.getByText(mistake, { exact: true })).toHaveCount(0)
  await expect(list.getByText(kept, { exact: true }).first()).toBeVisible()
  expect(await where(nursery, 'networks', ['name', mistake])).toEqual([])

  // The one with a post offers no Delete, and changes its name instead
  await expect(list.getByText(/One that has posts stays/)).toBeVisible()
  const sheet = await openSheet(page, kept)
  await expect(sheet.getByRole('button', { name: 'Save', exact: true })).toBeVisible()
  await expect(sheet.getByRole('button', { name: 'Delete', exact: true })).toHaveCount(0)
  const renamed = named('Board of the village')
  await rename(page, sheet, renamed)

  // Nor does it go any other way
  const refused = await teo.delete(`/api/tables/networks/records/${network}`)
  expect(refused.ok()).toBe(false)
  expect(await refused.text()).toMatch(/change its name rather than delete it/i)
  expect(await fieldsOf(nursery, 'networks', network)).toMatchObject({ name: renamed })
}

/** APP-TEMPLATE-SOCIAL-MEDIA-061 */
async function expectCampaignDeleted(nursery: Nursery, page: Page): Promise<void> {
  const [first, name] = [named('Open garden'), named('Open garden week')]
  await welcomeTeo(nursery)
  await openPage(page, nursery, '/campaigns', TEO)
  await page.getByRole('button', { name: 'New campaign', exact: true }).click()
  await page.getByRole('dialog').getByLabel('Name').fill(first)
  await pressOnPage(page, 'Add the campaign')
  await expect(page.getByRole('main').getByText(first, { exact: true }).first()).toBeVisible()
  const [campaign] = await where(nursery, 'campaigns', ['name', first])
  const post = await newPost(nursery)
  const joined = await change(nursery, ['posts', post.id], { campaign: campaign!.id })
  expect(joined.status(), await joined.text()).toBe(200)

  await openPage(page, nursery, '/campaigns', TEO)
  await rename(page, await openSheet(page, first), name)
  await openPage(page, nursery, '/campaigns', TEO)
  await deleteFromSheet(page, await openSheet(page, name), 'Its posts stay.')
  await expect(page.getByRole('main').getByText(name, { exact: true })).toHaveCount(0)
  expect(await where(nursery, 'campaigns', ['name', name])).toEqual([])
  await expectRecord(nursery, ['posts', post.id], {
    title: post.title,
    state: 'Draft',
    campaign: null,
  })
  await openPage(page, nursery, '/posts', TEO)
  await expect(page.getByRole('main').getByText(post.title).first()).toBeVisible()
}

test.describe('US-TEMPLATE-SOCIAL-MEDIA-012: Start from an empty app', () => {
  const nursery = useNursery({ demo: false })

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-052: an empty app opens on what to do first',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: an app with no record
      // WHEN: Ines opens it
      // THEN: To publish says that nothing is planned, and leads to her networks and to a first post
      await expectFirstSteps(nursery(), page)
    }
  )

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-053: no page is empty without a sentence that says what goes there',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: an app with no record
      // WHEN: Ines opens each page
      // THEN: each says what will be there
      await expectEmptyPagesSpeak(nursery(), page)
    }
  )

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-054: a network is a name she gives, with the address of her page and the longest text it takes',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the page of her networks, with none
      // WHEN: Ines adds one of her own
      // THEN: it is on the list, and can be ticked on a post
      await expectNetworkNamed(nursery(), page)
    }
  )

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-055: nobody opens the app without an account, and nobody makes one alone',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: somebody with no account
      // WHEN: they open To publish, then try to sign up
      // THEN: they are asked to sign in, and no account is made
      await expectClosed(nursery(), page)
    }
  )

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-060: a network added by mistake is deleted from its sheet, and one with posts stays and only changes its name',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a network added by mistake, one with a post, and Teo, a member who looks after no account
      // WHEN: Teo deletes the first from its sheet, then opens the sheet of the other
      // THEN: the first is off the list; the other offers no Delete, takes a new name, and its delete is refused
      await expectNetworkDeleted(nursery(), page)
    }
  )

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-061: a campaign is added, changed and deleted, and its posts stay',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a campaign Teo has added, and a post that joined it
      // WHEN: Teo changes its name in its sheet, then deletes it
      // THEN: it is off the list, and the post is still among the posts
      await expectCampaignDeleted(nursery(), page)
    }
  )

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-START-FROM-AN-EMPTY-APP-REGRESSION: Start from an empty app',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-SOCIAL-MEDIA-052: an empty app opens on what to do first', async () => {
        await expectFirstSteps(nursery(), page)
      })

      await test.step('APP-TEMPLATE-SOCIAL-MEDIA-053: no page is empty without a sentence that says what goes there', async () => {
        await expectEmptyPagesSpeak(nursery(), page)
      })

      await test.step('APP-TEMPLATE-SOCIAL-MEDIA-054: a network is a name she gives, with the address of her page and the longest text it takes', async () => {
        await expectNetworkNamed(nursery(), page)
      })

      await test.step('APP-TEMPLATE-SOCIAL-MEDIA-055: nobody opens the app without an account, and nobody makes one alone', async () => {
        await expectClosed(nursery(), page)
      })

      await test.step('APP-TEMPLATE-SOCIAL-MEDIA-060: a network added by mistake is deleted from its sheet, and one with posts stays and only changes its name', async () => {
        await expectNetworkDeleted(nursery(), page)
      })

      await test.step('APP-TEMPLATE-SOCIAL-MEDIA-061: a campaign is added, changed and deleted, and its posts stay', async () => {
        await expectCampaignDeleted(nursery(), page)
      })
    }
  )
})
