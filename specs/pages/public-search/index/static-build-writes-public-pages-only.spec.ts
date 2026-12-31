/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import type { AppEncoded } from '@/domain/models/app'

/**
 * E2E Tests for Public-pages Search — the static build writes public pages only
 *
 * Source: docs/user-stories/as-developer/pages/public-search/index.md
 * User Story: US-PAGES-PUBLIC-SEARCH-008
 *
 * `sovrium build` emits HTML for public pages alone: a page whose `access` is `authenticated` or a
 * list of roles has no file in `dist/`. The `isPublicPage` predicate decides.
 *
 * Note: this spec does NOT require a page-scoped `search-input` component. Specs 005 (index-side) +
 * 008 (HTML-side) cover both surfaces of the same safety boundary.
 */

test.describe('US-PAGES-PUBLIC-SEARCH-008: Static build writes public pages only', () => {
  test(
    'APP-PUBLIC-SEARCH-STATIC-BUILD-001: dist/<auth-page>/index.html is NOT emitted',
    { tag: ['@spec', '@domain:pages'] },
    async ({ generateStaticSite }) => {
      // GIVEN: a schema with an authenticated page
      const schema = {
        name: 'test-app',
        pages: [
          {
            id: 'home',
            name: 'home',
            path: '/',
            components: [{ type: 'text', element: 'h1', content: 'Public homepage' }],
          },
          {
            id: 'dashboard',
            name: 'dashboard',
            path: '/dashboard',
            access: 'authenticated',
            components: [{ type: 'text', element: 'h1', content: 'Private dashboard' }],
          },
        ],
      } as unknown as AppEncoded

      // WHEN: sovrium build runs
      const outputDir = await generateStaticSite(schema)

      // THEN: neither shape of the authenticated page's HTML exists in dist/
      await expect(stat(join(outputDir, 'dashboard', 'index.html'))).rejects.toThrow()
      await expect(stat(join(outputDir, 'dashboard.html'))).rejects.toThrow()
    }
  )

  test(
    'APP-PUBLIC-SEARCH-STATIC-BUILD-002: public pages still emit while role-restricted pages are skipped',
    { tag: ['@spec', '@domain:pages'] },
    async ({ generateStaticSite }) => {
      // GIVEN: a schema with public + role-restricted pages
      const schema = {
        name: 'test-app',
        pages: [
          {
            id: 'home',
            name: 'home',
            path: '/',
            components: [{ type: 'text', element: 'h1', content: 'Public homepage' }],
          },
          {
            id: 'about',
            name: 'about',
            path: '/about',
            access: 'all',
            components: [{ type: 'text', element: 'p', content: 'Public about page' }],
          },
          {
            id: 'admin',
            name: 'admin',
            path: '/admin',
            access: ['admin'],
            components: [{ type: 'text', element: 'h1', content: 'Admin panel' }],
          },
        ],
      } as unknown as AppEncoded

      // WHEN: sovrium build runs
      const outputDir = await generateStaticSite(schema)

      // THEN: public pages still emit (either flat or nested shape — Hono toSSG)
      const aboutFlat = await stat(join(outputDir, 'about.html')).catch(() => null)
      const aboutNested = await stat(join(outputDir, 'about', 'index.html')).catch(() => null)
      expect((aboutFlat?.isFile() ?? false) || (aboutNested?.isFile() ?? false)).toBe(true)

      // AND: the role-restricted admin page is NOT emitted in either shape
      await expect(stat(join(outputDir, 'admin', 'index.html'))).rejects.toThrow()
      await expect(stat(join(outputDir, 'admin.html'))).rejects.toThrow()
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PUBLIC-SEARCH-STATIC-BUILD-REGRESSION: static builder respects access schema across all permutations',
    { tag: ['@regression', '@domain:pages'] },
    async ({ generateStaticSite }) => {
      // GIVEN: a schema covering public-default, public-explicit, auth, and role pages
      const schema = {
        name: 'test-app',
        pages: [
          {
            id: 'home',
            name: 'home',
            path: '/',
            components: [{ type: 'text', element: 'h1', content: 'Public homepage' }],
          },
          {
            id: 'about',
            name: 'about',
            path: '/about',
            access: 'all',
            components: [{ type: 'text', element: 'p', content: 'Public about page' }],
          },
          {
            id: 'dashboard',
            name: 'dashboard',
            path: '/dashboard',
            access: 'authenticated',
            components: [{ type: 'text', element: 'h1', content: 'Private dashboard' }],
          },
          {
            id: 'admin',
            name: 'admin',
            path: '/admin',
            access: ['admin'],
            components: [{ type: 'text', element: 'h1', content: 'Admin panel' }],
          },
        ],
      } as unknown as AppEncoded

      // WHEN: sovrium build runs
      const outputDir = await generateStaticSite(schema)

      await test.step('APP-PUBLIC-SEARCH-STATIC-BUILD-002: public pages emit (default access)', async () => {
        const homeFlat = await stat(join(outputDir, 'index.html')).catch(() => null)
        expect(homeFlat?.isFile() ?? false).toBe(true)
      })

      await test.step('APP-PUBLIC-SEARCH-STATIC-BUILD-002: public pages emit (explicit access: all)', async () => {
        const aboutFlat = await stat(join(outputDir, 'about.html')).catch(() => null)
        const aboutNested = await stat(join(outputDir, 'about', 'index.html')).catch(() => null)
        expect((aboutFlat?.isFile() ?? false) || (aboutNested?.isFile() ?? false)).toBe(true)
      })

      await test.step('APP-PUBLIC-SEARCH-STATIC-BUILD-001: authenticated page is NOT emitted', async () => {
        await expect(stat(join(outputDir, 'dashboard', 'index.html'))).rejects.toThrow()
        await expect(stat(join(outputDir, 'dashboard.html'))).rejects.toThrow()
      })

      await test.step('APP-PUBLIC-SEARCH-STATIC-BUILD-002: role-restricted page is NOT emitted', async () => {
        await expect(stat(join(outputDir, 'admin', 'index.html'))).rejects.toThrow()
        await expect(stat(join(outputDir, 'admin.html'))).rejects.toThrow()
      })
    }
  )
})
