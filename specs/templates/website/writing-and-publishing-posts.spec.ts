/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFile } from 'node:fs/promises'
import { expect, test } from '@/specs/fixtures/hermetic'
import {
  JONAH,
  MINA,
  apiAs,
  dataGrid,
  expectDrawerToShow,
  listRecords,
  listWorkflows,
  openedDrawer,
  recordBy,
  rowOpener,
  signIn,
  useSeededTemplate,
} from './kestrel'
import type { Browser, Page } from '@playwright/test'

/**
 * E2E Tests for the website template: writing and publishing posts (area REC)
 *
 * Source: docs/user-stories/template-apps/website/stories.md (US-TEMPLATE-WEBSITE-004)
 * Rows: docs/user-stories/template-apps/website/stories.md, REC-01 to REC-05
 *
 * Every criterion of this area is met: each asserts what the template does
 * today, and the regression folds them all. Criteria that write put the seed
 * back.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-WEBSITE-020 — REC-01 */
async function expectPostEditedInItsSheet(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/admin/posts`)
  await rowOpener(dataGrid(page), 'title', 'Empty states are onboarding').click()
  const drawer = openedDrawer(page)
  await expectDrawerToShow(drawer, 'Empty states are onboarding')

  // A summary edited in the side sheet is written to the post
  const post = await recordBy(page.request, url, 'posts', ['slug', 'empty-states'])
  await drawer
    .locator('[name="summary"]')
    .fill('An empty screen is the first lesson a product gives.')
  await drawer.getByRole('button', { name: 'Save', exact: true }).click()
  try {
    await expect
      .poll(
        async () =>
          (await recordBy(page.request, url, 'posts', ['slug', 'empty-states'])).fields['summary']
      )
      .toBe('An empty screen is the first lesson a product gives.')
  } finally {
    await page.request.patch(`${url}/api/tables/posts/records/${post.id}`, {
      data: { fields: { summary: post.fields['summary'] } },
    })
  }
}

/** APP-TEMPLATE-WEBSITE-021 — REC-02 */
async function expectUnpublishAndRepublish(page: Page, url: string): Promise<void> {
  const post = await recordBy(page.request, url, 'posts', ['slug', 'handover'])
  // Set back to Draft, the post leaves its address and the blog
  await page.request.patch(`${url}/api/tables/posts/records/${post.id}`, {
    data: { fields: { status: 'Draft' } },
  })
  try {
    expect((await fetch(`${url}/blog/handover`)).status).toBe(404)
    expect(await (await fetch(`${url}/blog`)).text()).not.toContain(
      'A handover developers can actually use'
    )
  } finally {
    // Published again, it is back
    await page.request.patch(`${url}/api/tables/posts/records/${post.id}`, {
      data: { fields: { status: 'Published' } },
    })
  }
  expect((await fetch(`${url}/blog/handover`)).status).toBe(200)
}

/** APP-TEMPLATE-WEBSITE-022 — REC-03 */
async function expectScheduledPostPublished(page: Page, url: string): Promise<void> {
  // publish-scheduled runs every hour
  const workflow = (await listWorkflows(page.request, url)).find(
    (w) => w.name === 'publish-scheduled'
  )
  expect(workflow?.state).toBe('active')
  expect(workflow?.triggers.map((t) => t.type)).toEqual(['cron'])

  // Once the scheduled post's date has come, a run publishes it
  const post = await recordBy(page.request, url, 'posts', ['slug', 'accessibility-audit'])
  await page.request.patch(`${url}/api/tables/posts/records/${post.id}`, {
    data: { fields: { published_at: '2026-11-01' } },
  })
  try {
    const run = await page.request.post(`${url}/api/automations/publish-scheduled/trigger`, {
      data: {},
    })
    expect(run.status()).toBeLessThan(300)
    await expect
      .poll(
        async () =>
          (await recordBy(page.request, url, 'posts', ['slug', 'accessibility-audit'])).fields[
            'status'
          ]
      )
      .toBe('Published')
    expect((await fetch(`${url}/blog/accessibility-audit`)).status).toBe(200)
  } finally {
    await page.request.patch(`${url}/api/tables/posts/records/${post.id}`, {
      data: { fields: { status: 'Scheduled', published_at: post.fields['published_at'] } },
    })
  }
}

/** APP-TEMPLATE-WEBSITE-023 — REC-04 */
async function expectEditorKeepsTheSiteCurrent(url: string): Promise<void> {
  // Jonah, an editor, changes the result of a case study
  const jonah = await apiAs(url, JONAH)
  const study = await recordBy(jonah, url, 'case_studies', ['slug', 'tidewell-ferries'])
  try {
    const edited = await jonah.patch(`/api/tables/case_studies/records/${study.id}`, {
      data: { fields: { result: 'Bookings finished up by half in eight weeks' } },
    })
    expect(edited.status()).toBe(200)
    // The public page shows it at once
    expect(await (await fetch(`${url}/work/tidewell-ferries`)).text()).toContain(
      'Bookings finished up by half in eight weeks'
    )
  } finally {
    await jonah.patch(`/api/tables/case_studies/records/${study.id}`, {
      data: { fields: { result: study.fields['result'] } },
    })
    await jonah.dispose()
  }
}

/** APP-TEMPLATE-WEBSITE-024 — REC-05 */
async function expectPostsExported(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/admin/posts`)
  const download = page.waitForEvent('download')
  await page
    .getByRole('group', { name: 'Post controls' })
    .getByRole('button', { name: 'Export CSV' })
    .click()
  const file = await download
  expect(file.suggestedFilename()).toBe('posts.csv')
  const csv = await readFile(String(await file.path()), 'utf8')
  // Every post is in it, by its slug
  for (const post of await listRecords(page.request, url, 'posts')) {
    expect(csv).toContain(String(post.fields['slug']))
  }
}

/** APP-TEMPLATE-WEBSITE-083 — REC-02 */
async function expectBulkPublish(page: Page, browser: Browser, url: string): Promise<void> {
  const unpublished = [
    { slug: 'pricing-page', title: 'What we learned redesigning a pricing page' },
    { slug: 'accessibility-audit', title: 'The accessibility audit we run on every project' },
  ] as const
  const before = await Promise.all(
    unpublished.map((p) => recordBy(page.request, url, 'posts', ['slug', p.slug]))
  )
  for (const p of unpublished) {
    expect((await fetch(`${url}/blog/${p.slug}`)).status, p.slug).toBe(404)
  }

  // An editor's Posts grid lists the posts but offers no selection and no Publish:
  // publishing is the admin's
  const jonahContext = await browser.newContext()
  try {
    const jonahPage = await jonahContext.newPage()
    await signIn(jonahPage, url, JONAH)
    await jonahPage.goto(`${url}/admin/posts`)
    const jonahGrid = dataGrid(jonahPage)
    await expect(jonahGrid.getByRole('row').filter({ hasText: unpublished[0].title })).toBeVisible()
    await expect(jonahGrid.getByRole('checkbox')).toHaveCount(0)
    await expect(jonahPage.getByRole('button', { name: 'Publish', exact: true })).toHaveCount(0)
  } finally {
    await jonahContext.close()
  }

  // Mina selects the draft and the scheduled post, and presses Publish
  await page.goto(`${url}/admin/posts`)
  const grid = dataGrid(page)
  for (const p of unpublished) {
    await grid.getByRole('row').filter({ hasText: p.title }).getByRole('checkbox').check()
  }
  await expect(grid.getByText('2 selected')).toBeVisible()
  await page.getByRole('button', { name: 'Publish', exact: true }).click()
  try {
    // The grid's bottom bar asks her to confirm, saying what happens, and offers Cancel
    await expect(grid).toContainText(
      'Publish the selected posts (2)? They go live on the blog at once.'
    )
    await expect(grid.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible()
    await grid.getByRole('button', { name: 'Publish', exact: true }).last().click()

    // Both posts go live at once: each address answers, and a visitor lists six posts
    for (const p of unpublished) {
      await expect.poll(async () => (await fetch(`${url}/blog/${p.slug}`)).status).toBe(200)
    }
    // The scheduled post, put live before its day, is dated today rather than next week
    const today = new Set([
      new Date().toISOString().slice(0, 10),
      new Date().toLocaleDateString('en-CA'),
    ])
    await expect
      .poll(async () => {
        const audit = await recordBy(page.request, url, 'posts', ['slug', 'accessibility-audit'])
        return today.has(String(audit.fields['published_at']).slice(0, 10))
      })
      .toBe(true)
    const visitorList = (await (
      await fetch(`${url}/api/tables/posts/records?limit=100`)
    ).json()) as { records: readonly unknown[] }
    expect(visitorList.records).toHaveLength(6)
  } finally {
    // Put both back as the seed wrote them
    for (const row of before) {
      await page.request.patch(`${url}/api/tables/posts/records/${row.id}`, {
        data: {
          fields: {
            status: row.fields['status'],
            published_at: row.fields['published_at'] ?? null,
          },
        },
      })
    }
  }
}

test.describe('US-TEMPLATE-WEBSITE-004: Writing and publishing posts', () => {
  const app = useSeededTemplate()

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), MINA)
  })

  test(
    'APP-TEMPLATE-WEBSITE-020: REC-01 · a post opens from the Posts grid in a side sheet, and a summary saved there is written to it',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Mina on the Posts page
      // WHEN: she opens Empty states are onboarding and saves a new summary
      // THEN: the sheet shows the post, and the summary is written
      await expectPostEditedInItsSheet(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-021: REC-02 · a post set back to Draft leaves its address and the blog, and set Published again it returns',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the published handover post
      // WHEN: Mina sets it to Draft, then back to Published
      // THEN: its address answers 404 and the blog drops it, then it answers again
      await expectUnpublishAndRepublish(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-022: REC-03 · publish-scheduled runs every hour and publishes a scheduled post once its date has come',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the scheduled accessibility audit post, its date moved to the past
      // WHEN: publish-scheduled runs
      // THEN: the post is Published and its address answers
      await expectScheduledPostPublished(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-023: REC-04 · an editor changes a case study, and the public page shows the change at once',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: Jonah, an editor, and the Tidewell Ferries case study
      // WHEN: he changes its result
      // THEN: /work/tidewell-ferries shows the new result
      await expectEditorKeepsTheSiteCurrent(app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-024: REC-05 · Export CSV above the posts downloads posts.csv, holding every post',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the six seeded posts
      // WHEN: Mina presses Export CSV
      // THEN: posts.csv carries the slug of every post
      await expectPostsExported(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-083: REC-02 · the admin selects the draft and the scheduled post, presses Publish and confirms, and both go live at once; an editor is offered no Publish',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: the Posts grid, with the pricing page draft and the scheduled accessibility audit
      // WHEN: Jonah selects a post, then Mina selects both, presses Publish and confirms
      // THEN: Jonah is offered no Publish; both addresses answer, the scheduled post is dated today, and a visitor lists six posts
      await expectBulkPublish(page, browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-REC-REGRESSION: the team writes, publishes and exports the posts',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page, browser }) => {
      test.setTimeout(300_000)
      const url = app.url()

      await test.step('APP-TEMPLATE-WEBSITE-020: a post edited in its sheet', async () => {
        await expectPostEditedInItsSheet(page, url)
      })

      await test.step('APP-TEMPLATE-WEBSITE-021: unpublish and publish again', async () => {
        await expectUnpublishAndRepublish(page, url)
      })

      await test.step('APP-TEMPLATE-WEBSITE-022: scheduled publishing', async () => {
        await expectScheduledPostPublished(page, url)
      })

      await test.step('APP-TEMPLATE-WEBSITE-023: an editor keeps the site current', async () => {
        await expectEditorKeepsTheSiteCurrent(url)
      })

      await test.step('APP-TEMPLATE-WEBSITE-024: the posts as CSV', async () => {
        await expectPostsExported(page, url)
      })

      await test.step('APP-TEMPLATE-WEBSITE-083: publishing several posts at once', async () => {
        await expectBulkPublish(page, browser, url)
      })
    }
  )
})
