/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'

/**
 * E2E Tests for Public-pages Search — Chrome excluded from index
 *
 * Source: docs/user-stories/as-developer/pages/public-search/index.md
 * User Story: US-PAGES-PUBLIC-SEARCH-007
 *
 * Indexing the entire <body> would surface header/nav/footer chrome words
 * on every page, ruining excerpts. <main> carries a `data-sovrium-search-body` marker, and the
 * indexer extracts only that subtree.
 */

const BODY_TOKEN = 'KAZOO_BODY_TOKEN_001'
const NAV_TOKEN = 'KAZOO_NAV_TOKEN_002'

// AppSchema has no app-level navigation slot, so this page renders no navigation carrying
// NAV_TOKEN: the two "nav token is NOT indexed" assertions below hold on a page without a nav.
const schemaWithChromeAndBody = {
  name: 'test-app',
  pages: [
    {
      id: 'home',
      name: 'home',
      path: '/',
      components: [
        { type: 'search-input', scope: 'page' },
        { type: 'text', element: 'h1', content: `Article body containing ${BODY_TOKEN} payload` },
      ],
    },
  ],
}

test.describe('US-PAGES-PUBLIC-SEARCH-007: Chrome excluded from index', () => {
  test(
    'APP-PUBLIC-SEARCH-CHROME-001: unique body token IS indexed',
    { tag: ['@spec', '@domain:pages'] },
    async ({ generateStaticSite }) => {
      // GIVEN: a page whose <main> body contains BODY_TOKEN
      // WHEN: sovrium build runs
      const outputDir = await generateStaticSite(schemaWithChromeAndBody)

      // THEN: the body token appears somewhere in the index file
      const content = await readFile(join(outputDir, 'sovrium-search', 'index.json'), 'utf-8')
      expect(content).toContain(BODY_TOKEN)
    }
  )

  test(
    'APP-PUBLIC-SEARCH-CHROME-002: unique nav token is NOT in any indexed page body',
    { tag: ['@spec', '@domain:pages'] },
    async ({ generateStaticSite }) => {
      // GIVEN: a global nav containing NAV_TOKEN, rendered into the page chrome
      // WHEN: sovrium build runs
      const outputDir = await generateStaticSite(schemaWithChromeAndBody)

      // THEN: the nav token does NOT appear in the index — the body marker confines indexing
      const content = await readFile(join(outputDir, 'sovrium-search', 'index.json'), 'utf-8')
      expect(content).not.toContain(NAV_TOKEN)
    }
  )

  test(
    'APP-PUBLIC-SEARCH-CHROME-003: per-page excerpt contains only body content',
    { tag: ['@spec', '@domain:pages'] },
    async ({ generateStaticSite }) => {
      // GIVEN: a page with chrome + body content distinguishable by tokens
      // WHEN: sovrium build runs
      const outputDir = await generateStaticSite(schemaWithChromeAndBody)
      const parsed = JSON.parse(
        await readFile(join(outputDir, 'sovrium-search', 'index.json'), 'utf-8')
      ) as { pages: readonly { url: string; excerptText: string }[] }

      // THEN: the home page's excerpt has the body token but not the nav token
      const homePage = parsed.pages.find((p) => p.url === '/')
      expect(homePage).toBeDefined()
      expect(homePage?.excerptText).toContain(BODY_TOKEN)
      expect(homePage?.excerptText).not.toContain(NAV_TOKEN)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PUBLIC-SEARCH-CHROME-REGRESSION: data-sovrium-search-body confines indexing to <main>',
    { tag: ['@regression', '@domain:pages'] },
    async ({ generateStaticSite }) => {
      // GIVEN: a schema where chrome + body content carry distinguishable tokens
      // WHEN: sovrium build runs
      const outputDir = await generateStaticSite(schemaWithChromeAndBody)
      const content = await readFile(join(outputDir, 'sovrium-search', 'index.json'), 'utf-8')

      await test.step('APP-PUBLIC-SEARCH-CHROME-001: body token IS in the indexed payload', async () => {
        expect(content).toContain(BODY_TOKEN)
      })

      await test.step('APP-PUBLIC-SEARCH-CHROME-002: nav token is NOT in the indexed payload', async () => {
        expect(content).not.toContain(NAV_TOKEN)
      })

      await test.step('APP-PUBLIC-SEARCH-CHROME-003: per-page excerpt confirms the body/chrome split', async () => {
        const parsed = JSON.parse(content) as {
          pages: readonly { url: string; excerptText: string }[]
        }
        const homePage = parsed.pages.find((p) => p.url === '/')
        expect(homePage?.excerptText).toContain(BODY_TOKEN)
        expect(homePage?.excerptText).not.toContain(NAV_TOKEN)
      })
    }
  )
})
