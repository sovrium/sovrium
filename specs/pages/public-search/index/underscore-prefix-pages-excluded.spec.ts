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
 * E2E Tests for Public-pages Search — Underscore-prefix pages excluded
 *
 * Source: docs/user-stories/as-developer/pages/public-search/index.md
 * User Story: US-PAGES-PUBLIC-SEARCH-006
 *
 * The static builder's convention: pages whose path starts with `/_` are admin/internal and never
 * emitted. The search index follows the same convention.
 *
 * The example path is `/_internal`, not `/_admin`. The operator console owns the `/_admin` subtree,
 * and a page declared inside it is a named boot failure. The subject here is the `/_` PREFIX, and
 * any underscore path exercises it identically.
 */

const schemaWithUnderscorePage = {
  name: 'test-app',
  pages: [
    {
      id: 'home',
      name: 'home',
      path: '/',
      components: [
        { type: 'search-input', scope: 'page' },
        { type: 'text', element: 'h1', content: 'Public homepage content' },
      ],
    },
    {
      id: 'admin-internal',
      name: 'admin-internal',
      path: '/_internal',
      access: 'all',
      components: [
        { type: 'text', element: 'h1', content: 'INTERNAL_UNDERSCORE_TOKEN admin internal page' },
      ],
    },
  ],
} as unknown as AppEncoded

test.describe('US-PAGES-PUBLIC-SEARCH-006: Underscore-prefix pages excluded', () => {
  test(
    'APP-PUBLIC-SEARCH-UNDERSCORE-001: page with path /_internal is absent from the index URL list',
    { tag: ['@spec', '@domain:pages'] },
    async ({ generateStaticSite }) => {
      // GIVEN: a schema with an /_internal internal page (even with access: 'all')
      // WHEN: sovrium build runs
      const outputDir = await generateStaticSite(schemaWithUnderscorePage)

      // THEN: the underscore-prefixed page is absent from the index URL list
      const content = await readFile(join(outputDir, 'sovrium-search', 'index.json'), 'utf-8')
      const parsed = JSON.parse(content) as { pages: readonly { url: string }[] }
      expect(parsed.pages.map((p) => p.url)).not.toContain('/_internal')
    }
  )

  test(
    'APP-PUBLIC-SEARCH-UNDERSCORE-002: internal page tokens are absent from indexed content',
    { tag: ['@spec', '@domain:pages'] },
    async ({ generateStaticSite }) => {
      // GIVEN: a schema with an /_internal page whose body has a unique token
      // WHEN: sovrium build runs
      const outputDir = await generateStaticSite(schemaWithUnderscorePage)

      // THEN: the internal token is not present in any indexed page's excerpt or tokens
      const content = await readFile(join(outputDir, 'sovrium-search', 'index.json'), 'utf-8')
      expect(content).not.toContain('INTERNAL_UNDERSCORE_TOKEN')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PUBLIC-SEARCH-UNDERSCORE-REGRESSION: underscore-prefix convention applies to search index',
    { tag: ['@regression', '@domain:pages'] },
    async ({ generateStaticSite }) => {
      // GIVEN: a schema with a /_internal page that has access: 'all' (would otherwise be public)
      // WHEN: sovrium build runs
      const outputDir = await generateStaticSite(schemaWithUnderscorePage)
      const content = await readFile(join(outputDir, 'sovrium-search', 'index.json'), 'utf-8')
      const parsed = JSON.parse(content) as { pages: readonly { url: string }[] }

      await test.step('APP-PUBLIC-SEARCH-UNDERSCORE-001: underscore-prefixed URL is excluded from pages list', async () => {
        expect(parsed.pages.map((p) => p.url)).not.toContain('/_internal')
      })

      await test.step('APP-PUBLIC-SEARCH-UNDERSCORE-002: internal page content is absent from the index payload', async () => {
        expect(content).not.toContain('INTERNAL_UNDERSCORE_TOKEN')
      })

      await test.step('APP-PUBLIC-SEARCH-UNDERSCORE-001: the public homepage IS still indexed', async () => {
        expect(parsed.pages.map((p) => p.url)).toContain('/')
      })
    }
  )
})
