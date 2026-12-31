/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import { LEO, scaffoldNotes, signIn, useSeededTemplate, workspaceNav } from './larkspur'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the projects template: sites and published pages (area APP)
 *
 * Source: docs/user-stories/template-apps/projects/stories.md (US-TEMPLATE-PROJECTS-007)
 * Rows: docs/user-stories/template-apps/projects/stories.md, APP-01 to APP-05
 *
 * A criterion asserts what the template does; one marked `test.fixme` asserts what it does not do
 * yet, and the regression replays the others.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-PROJECTS-065 — APP-02 */
async function expectCustomizedWorkspace(page: Page, url: string): Promise<void> {
  await signIn(page, url, LEO)
  await page.goto(`${url}/`)
  // Its own title, favicon, navigation and colour
  await expect(page).toHaveTitle('Home · Larkspur Labs')
  await expect(page.locator('link[rel="icon"]').first()).toHaveAttribute('href', /favicon\.svg/)
  for (const label of ['Home', 'My tasks', 'Onboarding', 'All projects', 'All notes']) {
    await expect(workspaceNav(page).getByRole('link', { name: label }).first()).toBeVisible()
  }
  const primary = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--primary')
  )
  expect(primary).toContain('0.47 0.15 292')
}

/** APP-TEMPLATE-PROJECTS-066 — APP-01 */
async function expectPublishedHandbook(page: Page, url: string): Promise<void> {
  // A page of the wiki published to anyone, signed out
  await page.context().clearCookies()
  const response = await page.goto(`${url}/handbook`)
  expect(response?.status()).toBe(200)
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
  await expect(page).toHaveURL(`${url}/handbook`)
}

/** APP-TEMPLATE-PROJECTS-067 — APP-03 */
async function expectOwnDomainExplained(): Promise<void> {
  const notes = (await scaffoldNotes()).template
  expect(notes).toContain('BASE_URL')
  expect(notes).toMatch(/domain/i)
}

/** APP-TEMPLATE-PROJECTS-068 — APP-04 */
async function expectHandbookIndexed(url: string): Promise<void> {
  const sitemap = await fetch(`${url}/sitemap.xml`)
  expect(sitemap.status).toBe(200)
  expect(await sitemap.text()).toContain('/handbook')
  const page = await (await fetch(`${url}/handbook`)).text()
  expect(page).toMatch(/<meta name="description" content="[^"]+"/)
}

/** APP-TEMPLATE-PROJECTS-069 — APP-05 */
async function expectEmbeddedCalendar(page: Page, url: string): Promise<void> {
  await signIn(page, url, LEO)
  await page.goto(`${url}/wiki/rituals`)
  // The rituals calendar is embedded in the page, named for a reader who cannot see it
  const embed = page.locator('main iframe[title]').first()
  await expect(embed).toBeVisible()
  await expect(embed).toHaveAttribute('title', /calendar/i)
  await expect(embed).toHaveAttribute('src', /^https?:\/\/|^\//)
}

test.describe('US-TEMPLATE-PROJECTS-007: Sites and published pages', () => {
  const app = useSeededTemplate()

  test(
    'APP-TEMPLATE-PROJECTS-065: APP-02 · the workspace carries its own title, favicon, navigation and violet colour',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Leo on Home
      // WHEN: the page is read
      // THEN: Home · Larkspur Labs, its favicon, the sidebar tree and the declared primary colour
      await expectCustomizedWorkspace(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-066: APP-01 · the template publishes a team handbook at /handbook that anyone reads signed out',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, which declares /handbook open to everyone
      // WHEN: a visitor opens it signed out
      // THEN: it answers with the page, not a redirect
      await expectPublishedHandbook(page, app.url())
    }
  )

  test.fixme(
    'APP-TEMPLATE-PROJECTS-067: APP-03 · the template tells, in its own notes, how to serve the published pages on the team own domain',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the domain note
      // WHEN: the template part of its notes are read
      // THEN: it names BASE_URL and the domain
      await expectOwnDomainExplained()
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-068: APP-04 · the template lists the handbook in its sitemap with a description for search engines',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template, where /handbook is public with its meta description
      // WHEN: /sitemap.xml and the page are fetched
      // THEN: the sitemap lists it and the page describes itself
      await expectHandbookIndexed(app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-069: APP-05 · the template embeds the team calendar in the Team rituals page',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where Team rituals embeds a calendar
      // WHEN: Leo opens /wiki/rituals
      // THEN: the page holds a frame
      await expectEmbeddedCalendar(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-APP-REGRESSION: the workspace looks like the team own',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      await test.step('APP-TEMPLATE-PROJECTS-065: a customised workspace', async () => {
        await expectCustomizedWorkspace(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-066: the published handbook', async () => {
        await expectPublishedHandbook(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-068: the handbook indexed', async () => {
        await expectHandbookIndexed(app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-069: the embedded calendar', async () => {
        await expectEmbeddedCalendar(page, app.url())
      })
      // Not replayed here, `test.fixme` above: APP-TEMPLATE-PROJECTS-067
    }
  )
})
