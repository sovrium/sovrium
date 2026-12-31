/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import { MINA, SEEDED_TABLES, listRecords, recordBy, signIn, useSeededTemplate } from './kestrel'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the website template: content kept in tables (area DAT)
 *
 * Source: docs/user-stories/template-apps/website/stories.md (US-TEMPLATE-WEBSITE-002)
 * Rows: docs/user-stories/template-apps/website/stories.md, DAT-01 to DAT-04
 *
 * Every criterion asserts what the template does, and the regression replays them all.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-WEBSITE-013 — DAT-01 */
async function expectContentTables(page: Page, url: string): Promise<void> {
  // The site's content is kept in tables the seed fills
  for (const [table, count] of SEEDED_TABLES) {
    expect(await listRecords(page.request, url, table), table).toHaveLength(count)
  }

  // Each field keeps its kind: a status from its list, a date, a switch, a number
  const post = await recordBy(page.request, url, 'posts', ['slug', 'handover'])
  expect(['Draft', 'Scheduled', 'Published']).toContain(post.fields['status'])
  expect(String(post.fields['published_at'])).toMatch(/^\d{4}-\d{2}-\d{2}/)
  expect(typeof post.fields['featured']).toBe('boolean')
  const tidewell = await recordBy(page.request, url, 'case_studies', ['slug', 'tidewell-ferries'])
  expect(typeof tidewell.fields['year']).toBe('number')
  expect(tidewell.fields['industry']).toBe('Transport')
}

/** APP-TEMPLATE-WEBSITE-014 — DAT-02 */
async function expectPostLinksAuthorAndTags(page: Page, url: string): Promise<void> {
  // A post is linked to its author and to its tags, and reads their names through the links
  const post = await recordBy(page.request, url, 'posts', ['slug', 'calmer-onboarding'])
  expect(post.fields['author_name']).toBe('Mina Sato')
  const tags = post.fields['tag_names']
  expect(Array.isArray(tags) ? tags.length : String(tags ?? '').length).toBeGreaterThan(0)

  // The post page shows the author read through the link
  await page.goto(`${url}/blog/calmer-onboarding`)
  await expect(page.getByRole('complementary', { name: 'About the author' })).toContainText(
    'Mina Sato'
  )
}

/** APP-TEMPLATE-WEBSITE-015 — DAT-03 */
async function expectRichFields(page: Page, url: string): Promise<void> {
  // A post keeps a formatted body, a cover, a publish date and a Featured switch
  const post = await recordBy(page.request, url, 'posts', ['slug', 'calmer-onboarding'])
  expect(String(post.fields['body'])).toContain('<h2>What we changed</h2>')
  expect(String(post.fields['cover_url'])).toMatch(/^\/api\/buckets\/images\/files\//)
  expect(post.fields['featured']).toBe(true)

  // Its page renders the body as headings and lists, not as text
  await page.goto(`${url}/blog/calmer-onboarding`)
  const article = page.locator('article')
  await expect(article.getByRole('heading', { level: 2, name: 'What we changed' })).toBeVisible()
  await expect(article.locator('ul li').first()).toBeVisible()
}

/** APP-TEMPLATE-WEBSITE-016 — DAT-04 */
async function expectImagesInAPublicBucket(page: Page, url: string): Promise<void> {
  // The covers are files in the template's public bucket, which a visitor loads with no session
  const post = await recordBy(page.request, url, 'posts', ['slug', 'calmer-onboarding'])
  const cover = await fetch(`${url}${String(post.fields['cover_url'])}`)
  expect(cover.status).toBe(200)
  expect(cover.headers.get('content-type')).toContain('image/')
}

test.describe('US-TEMPLATE-WEBSITE-002: Content kept in tables', () => {
  const app = useSeededTemplate()

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), MINA)
  })

  test(
    'APP-TEMPLATE-WEBSITE-013: DAT-01 · the posts, case studies, team and messages are tables of typed fields, filled by the seed',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the seeded template, Mina signed in
      // WHEN: she reads the four content tables
      // THEN: they hold the seeded records, each field its kind
      await expectContentTables(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-014: DAT-02 · a post is linked to its author and its tags, and its page shows the author read through the link',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the calmer onboarding post, written by Mina Sato
      // WHEN: Mina reads it and opens its page
      // THEN: it names its author and tags, and the page shows Mina Sato in About the author
      await expectPostLinksAuthorAndTags(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-015: DAT-03 · a post keeps a formatted body, a cover, a publish date and a Featured switch, and its page renders the body as headings and lists',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the calmer onboarding post
      // WHEN: Mina reads its fields and opens its page
      // THEN: the body holds its headings, the cover an image address, and the page draws them
      await expectRichFields(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-016: DAT-04 · the covers are files of the template public bucket, which a visitor loads with no session',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the cover of the calmer onboarding post
      // WHEN: it is fetched with no session
      // THEN: the bucket answers it as an image
      await expectImagesInAPublicBucket(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-DAT-REGRESSION: the content tables hold what the public pages read',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)
      const url = app.url()

      await test.step('APP-TEMPLATE-WEBSITE-013: typed content tables', async () => {
        await expectContentTables(page, url)
      })

      await test.step('APP-TEMPLATE-WEBSITE-014: author and tags linked', async () => {
        await expectPostLinksAuthorAndTags(page, url)
      })

      await test.step('APP-TEMPLATE-WEBSITE-015: rich fields', async () => {
        await expectRichFields(page, url)
      })

      await test.step('APP-TEMPLATE-WEBSITE-016: a public bucket', async () => {
        await expectImagesInAPublicBucket(page, url)
      })
    }
  )
})
