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
 * E2E Tests for content-directory sidebar group labels
 *
 * User Story: US-PAGES-LAYOUT-MARKDOWN-PAGES-009
 * Source: src/presentation/render/markdown/docs-sidebar-nav.tsx,
 *         src/domain/models/app/pages/content-dir.ts (ContentDirNav)
 *
 * A sidebar group label is not a heading, so it never competes with the article <h1> in the
 * document outline. Its text comes from `nav.groupLabels`, else from the group value humanized
 * (kebab to Title Case).
 */

test.describe('US-PAGES-LAYOUT-MARKDOWN-PAGES-009: collection nav group labels', () => {
  test(
    'APP-PAGES-MARKDOWN-089: sidebar group labels render as non-heading elements',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a content-directory docs page with a grouped sidebar
      const config = {
        name: 'nav-group-non-heading',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs/:path*',
            components: [],
            contentDir: {
              directory: 'specs/fixtures/content/docs',
              slugFrom: 'filename',
              nav: { enabled: true, groupBy: 'category' },
            },
            markdown: { layout: 'docs' },
          },
        ],
      } as unknown as AppEncoded
      await startServerWithSchema(config)

      // WHEN: the docs page renders with its sidebar
      await page.goto('/docs/getting-started')

      // THEN: the article's own <h1> is the only heading at that level — the
      // sidebar group labels are NOT rendered as headings competing with it
      await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
      const sidebar = page.locator('nav[aria-label], [data-component="docs-sidebar"]').first()
      await expect(sidebar.locator('h1, h2, h3')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-MARKDOWN-090: nav.groupLabels maps a raw groupBy key to its display label',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a sidebar grouped by category with an explicit label override
      const config = {
        name: 'nav-group-labels-map',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs/:path*',
            components: [],
            contentDir: {
              directory: 'specs/fixtures/content/docs',
              slugFrom: 'filepath',
              nav: {
                enabled: true,
                groupBy: 'category',
                groupLabels: { Guides: 'Developer Guides' },
              },
            },
            markdown: { layout: 'docs' },
          },
        ],
      } as unknown as AppEncoded
      await startServerWithSchema(config)

      // WHEN: the docs page renders
      await page.goto('/docs/guides/setup')

      // THEN: the mapped display label is shown for that group in the sidebar.
      // Scoped to the sidebar nav because the same group label also appears in
      // the article-header breadcrumb (Home → section → page).
      await expect(
        page.locator('[data-component="docs-sidebar-nav"]').getByText('Developer Guides')
      ).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MARKDOWN-091: an unmapped kebab-case group key is humanized to Title Case',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a sidebar grouped by a frontmatter field with kebab-case values
      // and NO groupLabels override
      const config = {
        name: 'nav-group-humanize',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs/:path*',
            components: [],
            contentDir: {
              directory: 'specs/fixtures/content/docs',
              slugFrom: 'filename',
              nav: { enabled: true, groupBy: 'section' },
            },
            markdown: { layout: 'docs' },
          },
        ],
      } as unknown as AppEncoded
      await startServerWithSchema(config)

      // WHEN: the docs page renders (a "getting-started" section value)
      await page.goto('/docs/getting-started')

      // THEN: the kebab key is humanized to Title Case for display
      await expect(page.getByText('Getting Started')).toBeVisible()
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-MARKDOWN-COLLECTION-NAV-GROUP-LABELS-REGRESSION: clean, labeled, non-heading sidebar groups',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a grouped sidebar with one explicit label and one humanized key
      const config = {
        name: 'nav-group-labels-regression',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs/:path*',
            components: [],
            contentDir: {
              directory: 'specs/fixtures/content/docs',
              slugFrom: 'filepath',
              nav: {
                enabled: true,
                groupBy: 'category',
                groupLabels: { Guides: 'Developer Guides' },
              },
            },
            markdown: { layout: 'docs' },
          },
        ],
      } as unknown as AppEncoded
      await startServerWithSchema(config)
      await page.goto('/docs/getting-started')

      await test.step('APP-PAGES-MARKDOWN-089: group labels are non-heading elements', async () => {
        await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
      })

      await test.step('APP-PAGES-MARKDOWN-090: groupLabels maps a key to its display label', async () => {
        await page.goto('/docs/guides/setup')
        // Scoped to the sidebar — the same label also appears in the
        // article-header breadcrumb.
        await expect(
          page.locator('[data-component="docs-sidebar-nav"]').getByText('Developer Guides')
        ).toBeVisible()
      })

      await test.step('APP-PAGES-MARKDOWN-091: unmapped kebab key humanized to Title Case', async () => {
        await page.goto('/docs/getting-started')
        // `exact` so the sidebar group label "Intro" is not confused with the
        // article body's "…introduces the basics" (substring collision).
        // Scoped to the sidebar to avoid the breadcrumb's matching label too.
        await expect(
          page.locator('[data-component="docs-sidebar-nav"]').getByText('Intro', { exact: true })
        ).toBeVisible()
      })
    }
  )
})
