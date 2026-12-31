/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import type { AppEncoded } from '@/domain/models/app'

/**
 * E2E Tests for Public-pages Search — Access filter excludes non-public pages
 *
 * Source: docs/user-stories/as-developer/pages/public-search/index.md
 * User Story: US-PAGES-PUBLIC-SEARCH-005
 *
 * Index-side safety property — authenticated/role-restricted content must
 * NEVER appear in the client-side index, which ships to all anonymous visitors.
 *
 * Cast note: TS widens the per-page `access` values across array members; the
 * cast unblocks module-level schema reuse across the five permutation tests.
 */

const mixedAccessSchema = {
  name: 'test-app',
  pages: [
    {
      id: 'home',
      name: 'home',
      path: '/',
      // access omitted = public default
      components: [
        { type: 'search-input', scope: 'page' },
        { type: 'text', element: 'h1', content: 'Home page public content' },
      ],
    },
    {
      id: 'about',
      name: 'about',
      path: '/about',
      access: 'all',
      components: [{ type: 'text', element: 'p', content: 'About page is public.' }],
    },
    {
      id: 'dashboard',
      name: 'dashboard',
      path: '/dashboard',
      access: 'authenticated',
      components: [{ type: 'text', element: 'h1', content: 'AUTH_ONLY_TOKEN dashboard text' }],
    },
    {
      id: 'admin',
      name: 'admin',
      path: '/admin',
      access: ['admin'],
      components: [{ type: 'text', element: 'h1', content: 'ADMIN_ONLY_TOKEN admin panel' }],
    },
    {
      id: 'gated',
      name: 'gated',
      path: '/gated',
      access: { require: 'authenticated', redirectTo: '/login' },
      components: [{ type: 'text', element: 'p', content: 'GATED_ONLY_TOKEN content.' }],
    },
  ],
} as unknown as AppEncoded

interface IndexShape {
  pages: readonly { url: string; title: string; excerptText: string }[]
}

const loadIndex = async (outputDir: string): Promise<IndexShape> => {
  const indexPath = join(outputDir, 'sovrium-search', 'index.json')
  return JSON.parse(await readFile(indexPath, 'utf-8')) as IndexShape
}

test.describe('US-PAGES-PUBLIC-SEARCH-005: Access filter excludes non-public pages', () => {
  test(
    'APP-PUBLIC-SEARCH-ACCESS-001: page with access: authenticated is absent from the index',
    { tag: ['@spec', '@domain:pages'] },
    async ({ generateStaticSite }) => {
      // GIVEN: a schema with one authenticated page among public ones
      // WHEN: sovrium build runs
      const outputDir = await generateStaticSite(mixedAccessSchema)
      const index = await loadIndex(outputDir)

      // THEN: the auth-required page is not in the index and its content is absent
      expect(index.pages.map((p) => p.url)).not.toContain('/dashboard')
      expect(index.pages.map((p) => p.excerptText).join(' ')).not.toContain('AUTH_ONLY_TOKEN')
    }
  )

  test(
    'APP-PUBLIC-SEARCH-ACCESS-002: page with access: [admin] role array is absent from the index',
    { tag: ['@spec', '@domain:pages'] },
    async ({ generateStaticSite }) => {
      // GIVEN: a schema with a role-restricted page
      // WHEN: sovrium build runs
      const outputDir = await generateStaticSite(mixedAccessSchema)
      const index = await loadIndex(outputDir)

      // THEN: the role-restricted page is absent from the index
      expect(index.pages.map((p) => p.url)).not.toContain('/admin')
      expect(index.pages.map((p) => p.excerptText).join(' ')).not.toContain('ADMIN_ONLY_TOKEN')
    }
  )

  test(
    'APP-PUBLIC-SEARCH-ACCESS-003: page with extended access.require shape is absent from the index',
    { tag: ['@spec', '@domain:pages'] },
    async ({ generateStaticSite }) => {
      // GIVEN: a schema with a gated page using { require, redirectTo }
      // WHEN: sovrium build runs
      const outputDir = await generateStaticSite(mixedAccessSchema)
      const index = await loadIndex(outputDir)

      // THEN: the gated page is excluded from the index
      expect(index.pages.map((p) => p.url)).not.toContain('/gated')
      expect(index.pages.map((p) => p.excerptText).join(' ')).not.toContain('GATED_ONLY_TOKEN')
    }
  )

  test(
    'APP-PUBLIC-SEARCH-ACCESS-004: page with access: all is present in the index',
    { tag: ['@spec', '@domain:pages'] },
    async ({ generateStaticSite }) => {
      // GIVEN: a schema with an explicit public page
      // WHEN: sovrium build runs
      const outputDir = await generateStaticSite(mixedAccessSchema)
      const index = await loadIndex(outputDir)

      // THEN: the public page IS in the index
      expect(index.pages.map((p) => p.url)).toContain('/about')
    }
  )

  test(
    'APP-PUBLIC-SEARCH-ACCESS-005: page with access omitted is present in the index (default public)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ generateStaticSite }) => {
      // GIVEN: a schema with an access-omitted page (default = public)
      // WHEN: sovrium build runs
      const outputDir = await generateStaticSite(mixedAccessSchema)
      const index = await loadIndex(outputDir)

      // THEN: the access-omitted page IS in the index
      expect(index.pages.map((p) => p.url)).toContain('/')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PUBLIC-SEARCH-ACCESS-REGRESSION: index respects all access shapes (public + auth + roles + require)',
    { tag: ['@regression', '@domain:pages'] },
    async ({ generateStaticSite }) => {
      // GIVEN: a schema with all five access permutations
      // WHEN: sovrium build runs
      const outputDir = await generateStaticSite(mixedAccessSchema)
      const index = await loadIndex(outputDir)
      const urls = index.pages.map((p) => p.url)
      const allText = index.pages.map((p) => p.excerptText).join(' ')

      await test.step('APP-PUBLIC-SEARCH-ACCESS-004: page with access: all is included', async () => {
        expect(urls).toContain('/about')
      })

      await test.step('APP-PUBLIC-SEARCH-ACCESS-005: page with access omitted is included (default public)', async () => {
        expect(urls).toContain('/')
      })

      await test.step('APP-PUBLIC-SEARCH-ACCESS-001: authenticated page is excluded (URL + token)', async () => {
        expect(urls).not.toContain('/dashboard')
        expect(allText).not.toContain('AUTH_ONLY_TOKEN')
      })

      await test.step('APP-PUBLIC-SEARCH-ACCESS-002: role-restricted page is excluded (URL + token)', async () => {
        expect(urls).not.toContain('/admin')
        expect(allText).not.toContain('ADMIN_ONLY_TOKEN')
      })

      await test.step('APP-PUBLIC-SEARCH-ACCESS-003: extended require-shape page is excluded (URL + token)', async () => {
        expect(urls).not.toContain('/gated')
        expect(allText).not.toContain('GATED_ONLY_TOKEN')
      })
    }
  )
})
