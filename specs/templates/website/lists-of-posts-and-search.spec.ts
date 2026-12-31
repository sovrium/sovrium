/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import { MINA, PUBLISHED, apiAs, blogCardTitles, galleryCards, useSeededTemplate } from './kestrel'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the website template: lists of posts and search (area VEW)
 *
 * Source: docs/user-stories/template-apps/website/stories.md (US-TEMPLATE-WEBSITE-003)
 * Rows: docs/user-stories/template-apps/website/stories.md, VEW-01 to VEW-03
 *
 * Every criterion of this area is met: each asserts what the template does
 * today, and the regression folds them all.
 * Every criterion reads the site as a visitor with no session. The demo holds fewer posts than
 * one page of the blog: the criterion of the pager publishes three more, and removes them.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-WEBSITE-017 — VEW-01 */
async function expectListsFilteredAndSorted(page: Page, url: string): Promise<void> {
  // The blog lists the published posts, the featured one first, then the newest
  await page.context().clearCookies()
  await page.goto(`${url}/blog`)
  expect(await blogCardTitles(page)).toEqual([...PUBLISHED])

  // The home page lists the featured case studies only, three of them
  await page.goto(`${url}/`)
  const work = page.getByRole('region', { name: 'Selected work' })
  await expect(galleryCards(work)).toHaveCount(3)
  for (const client of ['Tidewell Ferries', 'Northgate Clinic', 'Larder & Co']) {
    await expect(work).toContainText(client)
  }
}

/** Three posts older than every post of the demo, newest first: with its four, seven to list. */
const OLDER_POSTS = [
  {
    title: 'Naming things so the whole team finds them',
    slug: 'naming-things',
    summary: 'One name per idea, agreed on a Tuesday and used everywhere after that.',
    body: '<p>We keep a list of names on the wall, and we strike out the synonyms.</p>',
    published_at: '2026-09-28',
  },
  {
    title: 'What a client workshop is for',
    slug: 'client-workshops',
    summary: 'Three hours, one decision, and the people who can take it in the room.',
    body: '<p>A workshop that ends without a decision was a meeting.</p>',
    published_at: '2026-09-14',
  },
  {
    title: 'Drawing the error before the success',
    slug: 'errors-first',
    summary: 'Why we design the message people read when a payment fails first.',
    body: '<p>The success screen is easy. We start with the card that is refused.</p>',
    published_at: '2026-08-31',
  },
] as const

/** APP-TEMPLATE-WEBSITE-018 — VEW-02 */
async function expectBlogPaginated(page: Page, url: string): Promise<void> {
  const mina = await apiAs(url, MINA)
  const published: string[] = []
  try {
    // Mina publishes three older posts, so the blog has seven to list
    for (const post of OLDER_POSTS) {
      const created = await mina.post('/api/tables/posts/records', {
        data: { fields: { ...post, status: 'Published' } },
      })
      expect(created.status(), post.slug).toBe(201)
      published.push(String(((await created.json()) as { id: string | number }).id))
    }

    // The blog shows six posts on its first page, and a numbered pager under them
    await page.context().clearCookies()
    await page.goto(`${url}/blog`)
    const blog = page.locator('[data-component-type="gallery"]').first()
    await expect(galleryCards(blog)).toHaveCount(6)
    const pager = page.getByRole('navigation', { name: /pagination/i })
    await expect(pager.locator('[aria-current="page"]')).toHaveText('1')
    await expect(blog).not.toContainText(OLDER_POSTS[2].title)

    // Page 2 holds the seventh, the oldest published post
    await pager.getByRole('button', { name: '2', exact: true }).click()
    await expect(galleryCards(blog)).toHaveCount(1)
    await expect(blog).toContainText(OLDER_POSTS[2].title)

    // And the order runs on across the two pages
    await page.goto(`${url}/blog`)
    expect(await blogCardTitles(page)).toEqual([
      ...PUBLISHED,
      ...OLDER_POSTS.map((post) => post.title),
    ])
  } finally {
    // Take the three posts away, so the other criteria read the demo
    for (const id of published) await mina.delete(`/api/tables/posts/records/${id}`)
    await mina.dispose()
  }
}

/** APP-TEMPLATE-WEBSITE-019 — VEW-03 */
async function expectSiteSearch(page: Page, url: string): Promise<void> {
  // A visitor opens the search page and types a word of a post body
  await page.context().clearCookies()
  await page.goto(`${url}/search`)
  await expect(page.getByRole('heading', { level: 1, name: 'Search' })).toBeVisible()
  const box = page.getByRole('searchbox', { name: 'Search the blog' })
  await box.fill('progress bar')
  const results = page.locator('main [data-component-type="gallery"]').first()
  await expect(galleryCards(results)).toHaveCount(1)
  await expect(results).toContainText('Shipping a calmer onboarding')

  // A word only the draft holds finds nothing
  await box.fill('conclusions')
  await expect(galleryCards(results)).toHaveCount(0)
  await expect(results).toContainText(
    'No post holds those words. Try a shorter word, or read the whole blog.'
  )
  await expect(results).not.toContainText('What we learned redesigning a pricing page')
}

test.describe('US-TEMPLATE-WEBSITE-003: Lists of posts and search', () => {
  const app = useSeededTemplate()

  test(
    'APP-TEMPLATE-WEBSITE-017: VEW-01 · the blog lists the published posts, the featured one first then the newest, and the home page the three featured case studies',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a visitor with no session
      // WHEN: they open the blog, then the home page
      // THEN: the four published posts read in order, and Selected work holds the three featured clients
      await expectListsFilteredAndSorted(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-018: VEW-02 · the blog shows six posts a page, and page 2 of its pager holds the seventh',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the seeded site, its blog gallery paged by six, and three older posts Mina publishes
      // WHEN: a visitor opens the blog, then page 2 of its pager
      // THEN: six posts, then the seventh alone, in one order across the two pages
      await expectBlogPaginated(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-019: VEW-03 · on /search, a word of a post body typed in Search the blog finds that post, and a word of the draft finds nothing',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the seeded site's /search page over the published posts
      // WHEN: a visitor types progress bar, then conclusions
      // THEN: the calmer onboarding post, then nothing
      await expectSiteSearch(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-VEW-REGRESSION: a visitor finds the posts and the work through the lists',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)
      const url = app.url()

      await test.step('APP-TEMPLATE-WEBSITE-017: filtered, sorted lists', async () => {
        await expectListsFilteredAndSorted(page, url)
      })

      await test.step('APP-TEMPLATE-WEBSITE-018: six posts a page', async () => {
        await expectBlogPaginated(page, url)
      })

      await test.step('APP-TEMPLATE-WEBSITE-019: the site search', async () => {
        await expectSiteSearch(page, url)
      })
    }
  )
})
