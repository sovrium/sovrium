/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the per-article "Last updated" stamp
 *
 * User Story: US-PAGES-LAYOUT-MARKDOWN-PAGES-015
 * Source: src/presentation/render/markdown/markdown-page-resolver.ts (expose a
 *         resolved `lastUpdated`), src/presentation/render/page/markdown-article.tsx
 *         (render the stamp at the docs article foot)
 *
 * `lastUpdated` is resolved in `markdown-page-resolver.ts` and rendered by `markdown-article.tsx`.
 *
 * These specs lock a muted "Last updated <human date>" stamp rendered at the article FOOT
 * (near/above the prev/next chrome — the top header band stays uncrowded).
 *
 * Source precedence (no-maintenance, honest): an explicit `updated` (or `date`)
 * frontmatter field WINS; otherwise the stamp falls back to the content file's
 * modification time read at serve time. This is a resolver + renderer change
 * plus frontmatter RECOGNITION — NO new AppSchema property — and is automatic on
 * the `docs` layout for every contentDir article.
 *
 * Fixtures: the dedicated `specs/fixtures/content/docs-updates` collection —
 *   - `overview.md`      → no `updated` frontmatter → mtime fallback path.
 *   - `release-notes.md` → `updated: 2025-03-14` → frontmatter wins over mtime.
 * A dedicated directory keeps this feature's fixtures isolated from the shared
 * `content/docs` collection the sibling specs count against.
 */

const LAST_UPDATED_APP = {
  name: 'last-updated-app',
  pages: [
    {
      id: '1',
      name: 'docs',
      path: '/docs/:path*',
      components: [],
      contentDir: {
        directory: 'specs/fixtures/content/docs-updates',
        slugFrom: 'filepath' as const,
        sort: { field: 'order', direction: 'asc' as const },
        nav: { enabled: true, labelFrom: 'title' },
      },
      markdown: { layout: 'docs' as const },
    },
  ],
}

test.describe('US-PAGES-LAYOUT-MARKDOWN-PAGES-015: last updated', () => {
  test(
    'APP-PAGES-MARKDOWN-104: a docs article renders a "Last updated" stamp with a date (mtime fallback when no frontmatter date)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a docs collection whose `overview` article declares NO `updated`
      // frontmatter (so the stamp must fall back to the file's mtime)
      await startServerWithSchema(LAST_UPDATED_APP)

      // WHEN: that article renders
      await page.goto('/docs/overview')

      // THEN: a muted "Last updated" stamp appears at the article foot, carrying
      // a date derived from the content file's modification time
      const lastUpdated = page.locator('[data-component="docs-last-updated"]')
      await expect(lastUpdated).toBeVisible()
      await expect(lastUpdated).toContainText(/last updated/i)
      // an absolute human date is shown — assert a 4-digit year is present
      await expect(lastUpdated).toContainText(/20\d\d/)
    }
  )

  test(
    'APP-PAGES-MARKDOWN-105: an explicit `updated` frontmatter date wins over the file mtime',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the same collection; the `release-notes` article declares
      // `updated: 2025-03-14` in its frontmatter
      await startServerWithSchema(LAST_UPDATED_APP)

      // WHEN: that article renders
      await page.goto('/docs/release-notes')

      // THEN: the stamp shows the explicit 2025 frontmatter date. Because the
      // file's mtime is its checkout time (a later year), a 2025 date can only
      // come from the frontmatter — proving frontmatter wins over mtime.
      const lastUpdated = page.locator('[data-component="docs-last-updated"]')
      await expect(lastUpdated).toBeVisible()
      await expect(lastUpdated).toContainText(/last updated/i)
      await expect(lastUpdated).toContainText('2025')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-MARKDOWN-LAST-UPDATED-REGRESSION: the docs article foot stamps a last-updated date, frontmatter winning over mtime',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      await startServerWithSchema(LAST_UPDATED_APP)

      await test.step('APP-PAGES-MARKDOWN-104: the mtime-fallback article shows a "Last updated" date', async () => {
        await page.goto('/docs/overview')
        const lastUpdated = page.locator('[data-component="docs-last-updated"]')
        await expect(lastUpdated).toBeVisible()
        await expect(lastUpdated).toContainText(/last updated/i)
        await expect(lastUpdated).toContainText(/20\d\d/)
      })

      await test.step('APP-PAGES-MARKDOWN-105: the `updated` frontmatter date wins over mtime', async () => {
        await page.goto('/docs/release-notes')
        const lastUpdated = page.locator('[data-component="docs-last-updated"]')
        await expect(lastUpdated).toContainText('2025')
      })
    }
  )
})
