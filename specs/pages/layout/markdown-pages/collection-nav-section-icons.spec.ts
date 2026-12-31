/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { AppEncoded } from '@/domain/models/app'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Collection Nav Section Icons (config-driven sidebar icons)
 *
 * User Story: US-PAGES-LAYOUT-MARKDOWN-PAGES-012
 * Source: src/domain/models/app/pages/content-dir.ts (ContentDirNav — `groupIcons`)
 *
 * `nav.groupIcons` names the icon of each sidebar section; a section it does not name is drawn
 * label-only.
 *
 * Icon DOM contract: lucide-react renders each icon as
 * `<svg class="lucide lucide-<kebab-name> …">`, so a configured `compass` icon
 * resolves to `svg.lucide-compass`.
 *
 * Fixtures: `specs/fixtures/content/docs` group by `category` — values
 * `Intro` / `Guides` (neither is an admin-dashboard zone slug, so the sidebar
 * renders the flat expanded section stack, not the tabbed switcher; the icon
 * sits on the group label).
 */

test.describe('US-PAGES-LAYOUT-MARKDOWN-PAGES-012: Collection Nav Section Icons', () => {
  test(
    'APP-PAGES-MARKDOWN-097: a nav.groupIcons entry renders the configured Lucide icon as the section glyph',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a docs collection grouped by `category` with a config-set icon
      // for the `Intro` section (the `compass` glyph)
      const config = {
        name: 'nav-section-icons',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs/:path*',
            components: [],
            contentDir: {
              directory: 'specs/fixtures/content/docs',
              slugFrom: 'filename',
              nav: {
                enabled: true,
                groupBy: 'category',
                labelFrom: 'title',
                groupIcons: { Intro: 'compass' },
              },
            },
            markdown: { layout: 'docs' },
          },
        ],
      } as unknown as AppEncoded
      await startServerWithSchema(config)

      // WHEN: a docs page renders
      await page.goto('/docs/getting-started')

      // THEN: the `Intro` section group renders the configured `compass` icon as
      // a leading SVG glyph (decorative, aria-hidden) — proving the config value is consumed
      const sidebar = page.locator('[data-component="docs-sidebar-nav"]')
      const introGroup = sidebar.locator('[data-nav-group="Intro"]')
      await expect(introGroup).toHaveCount(1)
      await expect(introGroup.locator('svg.lucide-compass')).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-MARKDOWN-098: a section with no groupIcons entry renders label-only and preserves the single <h1>',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the same docs collection — only `Intro` has a configured icon,
      // `Guides` has none
      const config = {
        name: 'nav-section-icons-fallback',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs/:path*',
            components: [],
            contentDir: {
              directory: 'specs/fixtures/content/docs',
              slugFrom: 'filename',
              nav: {
                enabled: true,
                groupBy: 'category',
                labelFrom: 'title',
                groupIcons: { Intro: 'compass' },
              },
            },
            markdown: { layout: 'docs' },
          },
        ],
      } as unknown as AppEncoded
      await startServerWithSchema(config)

      // WHEN: a docs page renders
      await page.goto('/docs/getting-started')

      // THEN: the unmapped `Guides` section renders label-only — no leading
      // section SVG glyph (graceful fallback)
      const sidebar = page.locator('[data-component="docs-sidebar-nav"]')
      const guidesGroup = sidebar.locator('[data-nav-group="Guides"]')
      await expect(guidesGroup).toHaveCount(1)
      await expect(guidesGroup.locator('svg.lucide')).toHaveCount(0)

      // AND: the decorative icon does not enter the document outline — the
      // article keeps exactly one <h1>
      await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression). ONE optimized test: a configured section icon renders while an
  // unmapped section falls back to label-only, single-<h1> preserved.
  // ==========================================================================
  test(
    'APP-PAGES-MARKDOWN-COLLECTION-NAV-SECTION-ICONS-REGRESSION: configured icon renders, unmapped section falls back',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      const config = {
        name: 'nav-section-icons-regression',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs/:path*',
            components: [],
            contentDir: {
              directory: 'specs/fixtures/content/docs',
              slugFrom: 'filename',
              nav: {
                enabled: true,
                groupBy: 'category',
                labelFrom: 'title',
                groupIcons: { Intro: 'compass' },
              },
            },
            markdown: { layout: 'docs' },
          },
        ],
      } as unknown as AppEncoded

      await test.step('Setup: boot the docs collection with a config-set section icon', async () => {
        await startServerWithSchema(config)
        await page.goto('/docs/getting-started')
      })

      await test.step('APP-PAGES-MARKDOWN-097: the configured Intro icon renders', async () => {
        const introGroup = page.locator(
          '[data-component="docs-sidebar-nav"] [data-nav-group="Intro"]'
        )
        await expect(introGroup.locator('svg.lucide-compass')).toHaveCount(1)
      })

      await test.step('APP-PAGES-MARKDOWN-098: the unmapped Guides section is label-only, single <h1> preserved', async () => {
        const guidesGroup = page.locator(
          '[data-component="docs-sidebar-nav"] [data-nav-group="Guides"]'
        )
        await expect(guidesGroup.locator('svg.lucide')).toHaveCount(0)
        await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
      })
    }
  )
})
