/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  test,
  expect,
  createTempConfigFile,
  cleanupTempConfigFile,
  createTempPublicDir,
  cleanupTempPublicDir,
  startCliWithConfigFile,
} from '@/specs/fixtures'

/**
 * E2E Tests for Serving Static Assets — Page Precedence And Misses
 *
 * Source: src/infrastructure/server/server.ts (route mount order),
 *         src/infrastructure/server/route-setup/static-assets.ts (setupPublicDirRoute)
 * User Story: US-CLI-SERVING-STATIC-ASSETS-PRECEDENCE
 *
 * Covers the routing precedence: dynamic SSR pages win over the public directory
 * at colliding paths, the public directory is a fall-through for non-page paths,
 * and an unmatched path returns 404 (never 500).
 */

test.describe('US-CLI-SERVING-STATIC-ASSETS-PRECEDENCE: Page Precedence And Misses', () => {
  // ==========================================================================
  // @spec tests - EXHAUSTIVE coverage (one test per acceptance criterion)
  // ==========================================================================

  test(
    'CLI-SERVE-STATIC-008: SSR page at / wins over public-dir index.html',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An app with a dynamic SSR page at "/" AND a public directory whose
      // index.html says "Static asset index". The page renders a unique heading.
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'precedence-home',
          pages: [
            {
              name: 'home',
              path: '/',
              components: [{ type: 'text', element: 'h1', content: 'Dynamic SSR home page' }],
            },
          ],
        }),
        'json'
      )
      const { dir } = await createTempPublicDir()

      try {
        const server = await startCliWithConfigFile(configPath, { port: 0, publicDir: dir })

        try {
          // WHEN: Requesting the root path
          const response = await fetch(`${server.url}/`)
          const body = await response.text()

          // THEN: The dynamic SSR page wins — its heading is present and the
          // static index.html content is NOT served.
          expect(response.status).toBe(200)
          expect(body).toContain('Dynamic SSR home page')
          expect(body).not.toContain('Static asset index')
        } finally {
          await server.cleanup()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
        await cleanupTempPublicDir(dir)
      }
    }
  )

  test(
    'CLI-SERVE-STATIC-009: public-dir file at a non-page path is served (fall-through)',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An app with a page only at "/" plus a public directory containing
      // logo.png at a path that is NOT an app route.
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'precedence-fallthrough',
          pages: [
            {
              name: 'home',
              path: '/',
              components: [{ type: 'text', element: 'h1', content: 'Home' }],
            },
          ],
        }),
        'json'
      )
      const { dir } = await createTempPublicDir()

      try {
        const server = await startCliWithConfigFile(configPath, { port: 0, publicDir: dir })

        try {
          // WHEN: Requesting a non-page path that exists only in the public dir
          const response = await fetch(`${server.url}/logo.png`)

          // THEN: The static file is served (the catch-all fall-through engages)
          expect(response.status).toBe(200)
          expect(response.headers.get('content-type')).toContain('image/png')
        } finally {
          await server.cleanup()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
        await cleanupTempPublicDir(dir)
      }
    }
  )

  test(
    'CLI-SERVE-STATIC-010: a path absent from pages and public dir returns 404, not 500',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An app with a public directory that does NOT contain the requested file
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'precedence-miss' }),
        'json'
      )
      const { dir } = await createTempPublicDir()

      try {
        const server = await startCliWithConfigFile(configPath, { port: 0, publicDir: dir })

        try {
          // WHEN: Requesting a path that exists in neither pages nor the public dir
          const response = await fetch(`${server.url}/does-not-exist.json`)

          // THEN: A clean 404 is returned — a missing asset is not a server error
          expect(response.status).toBe(404)
          expect(response.status).not.toBe(500)
        } finally {
          await server.cleanup()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
        await cleanupTempPublicDir(dir)
      }
    }
  )

  // ==========================================================================
  // @regression test - ONE optimized integration test covering all @spec
  // acceptance criteria in this file as test.step() sections.
  // ==========================================================================

  test(
    'CLI-SERVE-STATIC-PRECEDENCE-REGRESSION: full page-precedence-and-misses workflow',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      // GIVEN: An app with a single SSR page at "/" plus a public directory whose
      // index.html collides with the page path; a unique non-page file; no /missing file.
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'precedence-regression',
          pages: [
            {
              name: 'home',
              path: '/',
              components: [{ type: 'text', element: 'h1', content: 'Dynamic SSR home page' }],
            },
          ],
        }),
        'json'
      )
      const { dir } = await createTempPublicDir()

      try {
        const server = await startCliWithConfigFile(configPath, { port: 0, publicDir: dir })

        try {
          await test.step('CLI-SERVE-STATIC-008: SSR page at / wins over index.html', async () => {
            const response = await fetch(`${server.url}/`)
            const body = await response.text()
            expect(response.status).toBe(200)
            expect(body).toContain('Dynamic SSR home page')
            expect(body).not.toContain('Static asset index')
          })

          await test.step('CLI-SERVE-STATIC-009: public-dir file at non-page path is served', async () => {
            const response = await fetch(`${server.url}/logo.png`)
            expect(response.status).toBe(200)
            expect(response.headers.get('content-type')).toContain('image/png')
          })

          await test.step('CLI-SERVE-STATIC-010: unmatched path returns 404 not 500', async () => {
            const response = await fetch(`${server.url}/does-not-exist.json`)
            expect(response.status).toBe(404)
            expect(response.status).not.toBe(500)
          })
        } finally {
          await server.cleanup()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
        await cleanupTempPublicDir(dir)
      }
    }
  )
})
