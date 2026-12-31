/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the docs-article "Copy / View as Markdown" affordances
 *
 * User Story: US-PAGES-LAYOUT-MARKDOWN-PAGES-014
 * Source: src/presentation/render/page/markdown-article.tsx (renderDocsArticleHeader)
 *
 * These specs lock the human twin of the per-page `.md` route (US-013): the header is a compact
 * pair:
 *   1. a "Copy as Markdown" button (client-side: copies the page's raw markdown
 *      to the clipboard; label flips to a copied-confirmation), and
 *   2. a "View as Markdown" link to the article's own per-page `.md` (the no-JS graceful-degrade
 *   fallback —
 *      the link always works even without the copy script).
 *
 * Both reuse the same per-page raw-markdown source. The copy control carries an
 * accessible name (`/copy.*markdown/i`) that is deliberately distinct from the
 * per-code-block "Copy" button so the two never collide. The affordance must
 * not disturb the single-`<h1>` document-outline invariant.
 *
 * Fixtures: the shared `specs/fixtures/content/docs` collection with nav enabled
 * (so the docs three-column layout + article header render).
 */

const DOCS_HEADER_APP = {
  name: 'copy-as-markdown-app',
  pages: [
    {
      id: '1',
      name: 'docs',
      path: '/docs/:path*',
      components: [],
      contentDir: {
        directory: 'specs/fixtures/content/docs',
        slugFrom: 'filepath' as const,
        nav: { enabled: true, labelFrom: 'title' },
      },
      markdown: { layout: 'docs' as const },
    },
  ],
}

test.describe('US-PAGES-LAYOUT-MARKDOWN-PAGES-014: copy / view as markdown', () => {
  test(
    'APP-PAGES-MARKDOWN-102: the docs header View-as-Markdown link points at the per-page .md (not /llms-full.txt), single <h1> preserved',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a docs collection rendering the three-column layout + article header
      await startServerWithSchema(DOCS_HEADER_APP)

      // WHEN: a docs article renders
      await page.goto('/docs/getting-started')

      // THEN: the article header's "View as Markdown" link points at THIS article's per-page `.md`
      // twin, not at the whole-site /llms-full.txt
      const header = page.locator('[data-component="docs-article-header"]')
      await expect(header).toBeVisible()
      const viewLink = header.getByRole('link', { name: /view as markdown/i })
      await expect(viewLink).toHaveAttribute('href', /\/docs\/getting-started\.md$/)

      // AND: the affordance does not add a heading — exactly one <h1> remains
      await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-MARKDOWN-103: the Copy-as-Markdown button copies the page raw markdown to the clipboard',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, context }) => {
      // GIVEN: clipboard permission granted and a rendered docs article
      await context.grantPermissions(['clipboard-read', 'clipboard-write'])
      await startServerWithSchema(DOCS_HEADER_APP)
      await page.goto('/docs/getting-started')

      // WHEN: the reader clicks the header's "Copy as Markdown" control
      const header = page.locator('[data-component="docs-article-header"]')
      const copyBtn = header.getByRole('button', { name: /copy.*markdown/i })
      await expect(copyBtn).toBeVisible()
      await copyBtn.click()

      // THEN: the page's raw markdown (starting at its # H1) is on the clipboard
      const clipboard = await page.evaluate(() => navigator.clipboard.readText())
      expect(clipboard).toContain('# Getting Started')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-MARKDOWN-COPY-AS-MARKDOWN-REGRESSION: the docs header repoints View-as-Markdown to the per-page .md and copies raw markdown to the clipboard',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page, context }) => {
      await context.grantPermissions(['clipboard-read', 'clipboard-write'])
      await startServerWithSchema(DOCS_HEADER_APP)
      await page.goto('/docs/getting-started')

      const header = page.locator('[data-component="docs-article-header"]')

      await test.step('APP-PAGES-MARKDOWN-102: View-as-Markdown link points at the per-page .md, single <h1> preserved', async () => {
        const viewLink = header.getByRole('link', { name: /view as markdown/i })
        await expect(viewLink).toHaveAttribute('href', /\/docs\/getting-started\.md$/)
        await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
      })

      await test.step('APP-PAGES-MARKDOWN-103: Copy-as-Markdown copies the raw markdown to the clipboard', async () => {
        await header.getByRole('button', { name: /copy.*markdown/i }).click()
        const clipboard = await page.evaluate(() => navigator.clipboard.readText())
        expect(clipboard).toContain('# Getting Started')
      })
    }
  )
})
