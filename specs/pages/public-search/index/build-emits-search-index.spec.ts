/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'

/**
 * E2E Tests for Public-pages Search — Build emits search index
 *
 * Source: docs/user-stories/as-developer/pages/public-search/index.md
 * User Story: US-PAGES-PUBLIC-SEARCH-002
 */

const schemaWithPageSearch = {
  name: 'test-app',
  pages: [
    {
      id: 'home',
      name: 'home',
      path: '/',
      components: [
        { type: 'search-input', scope: 'page', placeholder: 'Search...' },
        { type: 'text', element: 'h1', content: 'Welcome to the site' },
      ],
    },
    {
      id: 'about',
      name: 'about',
      path: '/about',
      components: [{ type: 'text', element: 'p', content: 'About this site content here.' }],
    },
  ],
}

test.describe('US-PAGES-PUBLIC-SEARCH-002: Build emits search index', () => {
  test(
    'APP-PUBLIC-SEARCH-BUILD-001: build writes sovrium-search/index.json with valid JSON',
    { tag: ['@spec', '@domain:pages'] },
    async ({ generateStaticSite }) => {
      // GIVEN: a schema containing a page-scoped `search-input` component
      // WHEN: sovrium build runs
      const outputDir = await generateStaticSite(schemaWithPageSearch)

      // THEN: the index file is emitted and parses as JSON
      const indexPath = join(outputDir, 'sovrium-search', 'index.json')
      const fileStat = await stat(indexPath)
      expect(fileStat.isFile()).toBe(true)

      const content = await readFile(indexPath, 'utf-8')
      const parsed = JSON.parse(content) as { pages?: unknown }
      expect(parsed).toBeDefined()
      expect(parsed.pages).toBeDefined()
    }
  )

  test(
    'APP-PUBLIC-SEARCH-BUILD-002: build writes sovrium-search/runtime.js alongside the index',
    { tag: ['@spec', '@domain:pages'] },
    async ({ generateStaticSite }) => {
      // GIVEN: a schema containing a page-scoped `search-input` component
      // WHEN: sovrium build runs
      const outputDir = await generateStaticSite(schemaWithPageSearch)

      // THEN: the client runtime script is emitted with non-zero size
      const runtimePath = join(outputDir, 'sovrium-search', 'runtime.js')
      const fileStat = await stat(runtimePath)
      expect(fileStat.isFile()).toBe(true)
      expect(fileStat.size).toBeGreaterThan(0)
    }
  )

  test(
    'APP-PUBLIC-SEARCH-BUILD-003: emitted index.json contains each indexed public page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ generateStaticSite }) => {
      // GIVEN: a schema with two public pages (home + about)
      // WHEN: sovrium build runs
      const outputDir = await generateStaticSite(schemaWithPageSearch)

      // THEN: the index includes both public pages with their URLs
      const indexPath = join(outputDir, 'sovrium-search', 'index.json')
      const content = await readFile(indexPath, 'utf-8')
      const parsed = JSON.parse(content) as { pages: readonly { url: string }[] }

      expect(parsed.pages).toBeInstanceOf(Array)
      expect(parsed.pages.length).toBeGreaterThanOrEqual(2)

      const urls = parsed.pages.map((p) => p.url)
      expect(urls).toContain('/')
      expect(urls).toContain('/about')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PUBLIC-SEARCH-BUILD-REGRESSION: build emits a valid index.json + runtime.js with public pages',
    { tag: ['@regression', '@domain:pages'] },
    async ({ generateStaticSite }) => {
      // GIVEN: a schema with a page-scoped `search-input` component and two public pages
      // WHEN: sovrium build runs
      const outputDir = await generateStaticSite(schemaWithPageSearch)

      await test.step('APP-PUBLIC-SEARCH-BUILD-001: index.json exists and is valid JSON', async () => {
        const indexPath = join(outputDir, 'sovrium-search', 'index.json')
        const fileStat = await stat(indexPath)
        expect(fileStat.isFile()).toBe(true)
        const parsed = JSON.parse(await readFile(indexPath, 'utf-8')) as { pages?: unknown }
        expect(parsed.pages).toBeDefined()
      })

      await test.step('APP-PUBLIC-SEARCH-BUILD-002: runtime.js exists and has non-zero size', async () => {
        const runtimePath = join(outputDir, 'sovrium-search', 'runtime.js')
        const fileStat = await stat(runtimePath)
        expect(fileStat.size).toBeGreaterThan(0)
      })

      await test.step('APP-PUBLIC-SEARCH-BUILD-003: index includes both public pages', async () => {
        const parsed = JSON.parse(
          await readFile(join(outputDir, 'sovrium-search', 'index.json'), 'utf-8')
        ) as { pages: readonly { url: string }[] }
        const urls = parsed.pages.map((p) => p.url)
        expect(urls).toContain('/')
        expect(urls).toContain('/about')
      })
    }
  )
})
