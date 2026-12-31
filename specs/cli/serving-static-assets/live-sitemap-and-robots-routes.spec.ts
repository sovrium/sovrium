/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { writeFile } from 'node:fs/promises'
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
 * E2E Tests for Serving Static Assets — Live Sitemap And Robots Routes
 *
 * Source: src/infrastructure/server/server.ts (live /sitemap.xml + /robots.txt routes),
 *         src/application/use-cases/server/static-content-generators.ts
 *         (generateSitemapContent, generateRobotsContent)
 * User Story: US-CLI-SERVING-STATIC-ASSETS-SEO
 *
 * Covers the live /sitemap.xml and /robots.txt routes, base-URL derivation from the
 * request Host + X-Forwarded-Proto (overridable via BASE_URL), and the SEO routes
 * winning over same-named files in the public directory.
 */

const seoConfig = JSON.stringify({
  name: 'serve-static-seo',
  pages: [
    {
      name: 'home',
      path: '/',
      components: [{ type: 'text', element: 'h1', content: 'Home' }],
    },
    {
      name: 'about',
      path: '/about',
      components: [{ type: 'text', element: 'h1', content: 'About us' }],
    },
  ],
})

test.describe('US-CLI-SERVING-STATIC-ASSETS-SEO: Live Sitemap And Robots Routes', () => {
  // ==========================================================================
  // @spec tests - EXHAUSTIVE coverage (one test per acceptance criterion)
  // ==========================================================================

  test(
    'CLI-SERVE-STATIC-011: GET /sitemap.xml lists indexable page paths',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An app with two indexable pages ("/" and "/about")
      const configPath = await createTempConfigFile(seoConfig, 'json')

      try {
        const server = await startCliWithConfigFile(configPath, { port: 0 })

        try {
          // WHEN: Requesting the live sitemap
          const response = await fetch(`${server.url}/sitemap.xml`)
          const xml = await response.text()

          // THEN: It is XML listing both page paths as <loc> entries
          expect(response.status).toBe(200)
          expect(response.headers.get('content-type')).toContain('xml')
          expect(xml).toContain('<urlset')
          expect(xml).toContain('<loc>')
          expect(xml).toContain('/about</loc>')
        } finally {
          await server.cleanup()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-SERVE-STATIC-012: GET /robots.txt references the sitemap URL',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An app with indexable pages
      const configPath = await createTempConfigFile(seoConfig, 'json')

      try {
        const server = await startCliWithConfigFile(configPath, { port: 0 })

        try {
          // WHEN: Requesting the live robots policy
          const response = await fetch(`${server.url}/robots.txt`)
          const body = await response.text()

          // THEN: It is a robots policy that points at the sitemap
          expect(response.status).toBe(200)
          expect(body).toContain('User-agent: *')
          expect(body).toContain('Sitemap:')
          expect(body).toContain('/sitemap.xml')
        } finally {
          await server.cleanup()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-SERVE-STATIC-013: sitemap base URL derives from Host + X-Forwarded-Proto',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A server with no BASE_URL configured, behind one declared proxy
      // (a forwarding header is believed only when TRUSTED_PROXY_HOPS says a
      // proxy wrote it — API-SECURITY-FORWARDED-HOST-003 is the other half)
      const configPath = await createTempConfigFile(seoConfig, 'json')

      try {
        const server = await startCliWithConfigFile(configPath, {
          port: 0,
          env: { TRUSTED_PROXY_HOPS: '1' },
        })

        try {
          // WHEN: Requesting the sitemap with a forwarded host + https proto
          const response = await fetch(`${server.url}/sitemap.xml`, {
            headers: {
              'X-Forwarded-Host': 'public.example.com',
              'X-Forwarded-Proto': 'https',
            },
          })
          const xml = await response.text()

          // THEN: The <loc> entries are addressed at the forwarded https host,
          // not at the internal localhost the server actually binds to.
          expect(response.status).toBe(200)
          expect(xml).toContain('https://public.example.com/about</loc>')
          expect(xml).not.toContain('localhost')
          // …nor the loopback address the harness actually binds (127.0.0.1)
          expect(xml).not.toContain(new URL(server.url).host)
        } finally {
          await server.cleanup()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-SERVE-STATIC-014: BASE_URL env var overrides the request-derived base URL',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A server with BASE_URL set to a canonical production origin
      const configPath = await createTempConfigFile(seoConfig, 'json')

      try {
        const server = await startCliWithConfigFile(configPath, {
          port: 0,
          env: { BASE_URL: 'https://canonical.sovrium.com' },
        })

        try {
          // WHEN: Requesting the sitemap with a DIFFERENT forwarded host
          const response = await fetch(`${server.url}/sitemap.xml`, {
            headers: { 'X-Forwarded-Host': 'other.example.com', 'X-Forwarded-Proto': 'http' },
          })
          const xml = await response.text()

          // THEN: BASE_URL wins — entries use the canonical origin, not the Host header
          expect(response.status).toBe(200)
          expect(xml).toContain('https://canonical.sovrium.com/about</loc>')
          expect(xml).not.toContain('other.example.com')
        } finally {
          await server.cleanup()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-SERVE-STATIC-015: /sitemap.xml and /robots.txt win over public-dir files',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A public directory that contains its OWN sitemap.xml and robots.txt
      // with distinctive sentinel content, served alongside the live SEO routes.
      const configPath = await createTempConfigFile(seoConfig, 'json')
      const { dir } = await createTempPublicDir()
      await writeFile(`${dir}/sitemap.xml`, '<!-- STATIC FILE SITEMAP SENTINEL -->')
      await writeFile(`${dir}/robots.txt`, 'STATIC FILE ROBOTS SENTINEL')

      try {
        const server = await startCliWithConfigFile(configPath, { port: 0, publicDir: dir })

        try {
          // WHEN: Requesting the SEO routes that collide with public-dir files
          const sitemap = await fetch(`${server.url}/sitemap.xml`)
          const sitemapBody = await sitemap.text()
          const robots = await fetch(`${server.url}/robots.txt`)
          const robotsBody = await robots.text()

          // THEN: The generated routes win — the static sentinel files are NOT served
          expect(sitemap.status).toBe(200)
          expect(sitemapBody).toContain('<urlset')
          expect(sitemapBody).not.toContain('STATIC FILE SITEMAP SENTINEL')

          expect(robots.status).toBe(200)
          expect(robotsBody).toContain('User-agent: *')
          expect(robotsBody).not.toContain('STATIC FILE ROBOTS SENTINEL')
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
    'CLI-SERVE-STATIC-SEO-REGRESSION: full live-sitemap-and-robots-routes workflow',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      // GIVEN: An app with two indexable pages plus a public directory that holds
      // its own sentinel sitemap.xml/robots.txt files to test route precedence.
      const configPath = await createTempConfigFile(seoConfig, 'json')
      const { dir } = await createTempPublicDir()
      await writeFile(`${dir}/sitemap.xml`, '<!-- STATIC FILE SITEMAP SENTINEL -->')
      await writeFile(`${dir}/robots.txt`, 'STATIC FILE ROBOTS SENTINEL')

      try {
        // First server: default base-URL derivation (no BASE_URL) behind one
        // declared proxy, public dir present.
        const server = await startCliWithConfigFile(configPath, {
          port: 0,
          publicDir: dir,
          env: { TRUSTED_PROXY_HOPS: '1' },
        })
        try {
          await test.step('CLI-SERVE-STATIC-011: GET /sitemap.xml lists page paths', async () => {
            const response = await fetch(`${server.url}/sitemap.xml`)
            const xml = await response.text()
            expect(response.status).toBe(200)
            expect(response.headers.get('content-type')).toContain('xml')
            expect(xml).toContain('<urlset')
            expect(xml).toContain('/about</loc>')
          })

          await test.step('CLI-SERVE-STATIC-012: GET /robots.txt references the sitemap', async () => {
            const response = await fetch(`${server.url}/robots.txt`)
            const body = await response.text()
            expect(response.status).toBe(200)
            expect(body).toContain('User-agent: *')
            expect(body).toContain('/sitemap.xml')
          })

          await test.step('CLI-SERVE-STATIC-013: base URL derives from Host + X-Forwarded-Proto', async () => {
            const response = await fetch(`${server.url}/sitemap.xml`, {
              headers: { 'X-Forwarded-Host': 'public.example.com', 'X-Forwarded-Proto': 'https' },
            })
            const xml = await response.text()
            expect(response.status).toBe(200)
            expect(xml).toContain('https://public.example.com/about</loc>')
            expect(xml).not.toContain('localhost')
            // …nor the loopback address the harness actually binds (127.0.0.1)
            expect(xml).not.toContain(new URL(server.url).host)
          })

          await test.step('CLI-SERVE-STATIC-015: SEO routes win over public-dir files', async () => {
            const sitemap = await fetch(`${server.url}/sitemap.xml`)
            const sitemapBody = await sitemap.text()
            expect(sitemapBody).toContain('<urlset')
            expect(sitemapBody).not.toContain('STATIC FILE SITEMAP SENTINEL')
            const robots = await fetch(`${server.url}/robots.txt`)
            const robotsBody = await robots.text()
            expect(robotsBody).toContain('User-agent: *')
            expect(robotsBody).not.toContain('STATIC FILE ROBOTS SENTINEL')
          })
        } finally {
          await server.cleanup()
        }

        // Second server: BASE_URL override (read at boot), CLI-SERVE-STATIC-014.
        const baseUrlServer = await startCliWithConfigFile(configPath, {
          port: 0,
          env: { BASE_URL: 'https://canonical.sovrium.com' },
        })
        try {
          await test.step('CLI-SERVE-STATIC-014: BASE_URL overrides request-derived base URL', async () => {
            const response = await fetch(`${baseUrlServer.url}/sitemap.xml`, {
              headers: { 'X-Forwarded-Host': 'other.example.com', 'X-Forwarded-Proto': 'http' },
            })
            const xml = await response.text()
            expect(response.status).toBe(200)
            expect(xml).toContain('https://canonical.sovrium.com/about</loc>')
            expect(xml).not.toContain('other.example.com')
          })
        } finally {
          await baseUrlServer.cleanup()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
        await cleanupTempPublicDir(dir)
      }
    }
  )
})
