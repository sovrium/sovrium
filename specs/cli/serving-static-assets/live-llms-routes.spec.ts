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
 * E2E Tests for Serving Static Assets — Live Llms Routes
 *
 * Source: src/infrastructure/server/server.ts (live /llms.txt + /llms-full.txt routes),
 *         src/application/use-cases/server/static-content-generators.ts
 *         (generateLlmsTxtContent, generateLlmsFullTxtContent)
 * User Story: US-CLI-SERVING-STATIC-ASSETS-LLMS
 *
 * The live /llms.txt and /llms-full.txt routes are served from `api/pages/seo-routes.ts`. Mirrors
 * the live-sitemap-and-robots-routes spec: base-URL derivation from Host + X-Forwarded-Proto, and
 * the generated routes winning over same-named public-directory files.
 */

const llmsConfig = JSON.stringify({
  name: 'serve-static-llms',
  pages: [
    {
      id: '1',
      name: 'docs',
      path: '/docs/:slug',
      components: [],
      contentDir: {
        directory: 'specs/fixtures/content/docs',
        slugFrom: 'filename',
        nav: { enabled: true, groupBy: 'category' },
      },
      markdown: { layout: 'docs' },
    },
  ],
})

test.describe('US-CLI-SERVING-STATIC-ASSETS-LLMS: Live Llms Routes', () => {
  test(
    'CLI-SERVE-STATIC-021: GET /llms.txt returns a llmstxt.org-structured document',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An app with content-directory docs pages
      const configPath = await createTempConfigFile(llmsConfig, 'json')
      try {
        const server = await startCliWithConfigFile(configPath, {
          port: 0,
          env: { SOVRIUM_CONTENT_DIR: process.cwd() },
        })
        try {
          // WHEN: Requesting the live llms.txt
          const response = await fetch(`${server.url}/llms.txt`)
          const body = await response.text()

          // THEN: It is a llmstxt.org-structured document (H1 + blockquote + H2)
          expect(response.status).toBe(200)
          expect(body).toMatch(/^# .+/m)
          expect(body).toMatch(/^> .+/m)
          expect(body).toMatch(/^## .+/m)
        } finally {
          await server.cleanup()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-SERVE-STATIC-022: GET /llms-full.txt returns the concatenated markdown bodies',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An app with content-directory docs pages
      const configPath = await createTempConfigFile(llmsConfig, 'json')
      try {
        const server = await startCliWithConfigFile(configPath, {
          port: 0,
          env: { SOVRIUM_CONTENT_DIR: process.cwd() },
        })
        try {
          // WHEN: Requesting the live llms-full.txt
          const response = await fetch(`${server.url}/llms-full.txt`)
          const body = await response.text()

          // THEN: It contains the full markdown body of the pages
          expect(response.status).toBe(200)
          expect(body).toContain('# Getting Started')
        } finally {
          await server.cleanup()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-SERVE-STATIC-023: llms route absolute URLs derive from Host + X-Forwarded-Proto',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A server with no BASE_URL configured, behind one declared proxy
      // (a forwarding header is believed only when TRUSTED_PROXY_HOPS says a
      // proxy wrote it)
      const configPath = await createTempConfigFile(llmsConfig, 'json')
      try {
        const server = await startCliWithConfigFile(configPath, {
          port: 0,
          env: { SOVRIUM_CONTENT_DIR: process.cwd(), TRUSTED_PROXY_HOPS: '1' },
        })
        try {
          // WHEN: Requesting llms.txt with a forwarded host + https proto
          const response = await fetch(`${server.url}/llms.txt`, {
            headers: { 'X-Forwarded-Host': 'public.example.com', 'X-Forwarded-Proto': 'https' },
          })
          const body = await response.text()

          // THEN: Page links are addressed at the forwarded https host
          expect(response.status).toBe(200)
          expect(body).toContain('https://public.example.com/docs/getting-started')
          expect(body).not.toContain('localhost')
          // …nor the loopback address the harness actually binds (127.0.0.1)
          expect(body).not.toContain(new URL(server.url).host)
        } finally {
          await server.cleanup()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-SERVE-STATIC-024: /llms.txt and /llms-full.txt win over public-dir files',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A public directory with its OWN sentinel llms files
      const configPath = await createTempConfigFile(llmsConfig, 'json')
      const { dir } = await createTempPublicDir()
      await writeFile(`${dir}/llms.txt`, 'STATIC FILE LLMS SENTINEL')
      await writeFile(`${dir}/llms-full.txt`, 'STATIC FILE LLMS FULL SENTINEL')
      try {
        const server = await startCliWithConfigFile(configPath, {
          port: 0,
          publicDir: dir,
          env: { SOVRIUM_CONTENT_DIR: process.cwd() },
        })
        try {
          // WHEN: Requesting the llms routes that collide with public-dir files
          const llms = await fetch(`${server.url}/llms.txt`)
          const llmsBody = await llms.text()
          const full = await fetch(`${server.url}/llms-full.txt`)
          const fullBody = await full.text()

          // THEN: The generated routes win — the static sentinel files are NOT served
          expect(llms.status).toBe(200)
          expect(llmsBody).not.toContain('STATIC FILE LLMS SENTINEL')
          expect(full.status).toBe(200)
          expect(fullBody).not.toContain('STATIC FILE LLMS FULL SENTINEL')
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
  // @regression test
  // ==========================================================================

  test(
    'CLI-SERVE-STATIC-LLMS-REGRESSION: full live-llms-routes workflow',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      // GIVEN: An app with content-directory docs pages + a public dir holding
      // sentinel llms files to test route precedence.
      const configPath = await createTempConfigFile(llmsConfig, 'json')
      const { dir } = await createTempPublicDir()
      await writeFile(`${dir}/llms.txt`, 'STATIC FILE LLMS SENTINEL')
      await writeFile(`${dir}/llms-full.txt`, 'STATIC FILE LLMS FULL SENTINEL')
      try {
        const server = await startCliWithConfigFile(configPath, {
          port: 0,
          publicDir: dir,
          env: { SOVRIUM_CONTENT_DIR: process.cwd(), TRUSTED_PROXY_HOPS: '1' },
        })
        try {
          await test.step('CLI-SERVE-STATIC-021: GET /llms.txt is llmstxt.org-structured', async () => {
            const response = await fetch(`${server.url}/llms.txt`)
            const body = await response.text()
            expect(response.status).toBe(200)
            expect(body).toMatch(/^# .+/m)
            expect(body).toMatch(/^## .+/m)
          })

          await test.step('CLI-SERVE-STATIC-022: GET /llms-full.txt concatenates bodies', async () => {
            const response = await fetch(`${server.url}/llms-full.txt`)
            const body = await response.text()
            expect(body).toContain('# Getting Started')
          })

          await test.step('CLI-SERVE-STATIC-023: absolute URLs derive from Host + proto', async () => {
            const response = await fetch(`${server.url}/llms.txt`, {
              headers: { 'X-Forwarded-Host': 'public.example.com', 'X-Forwarded-Proto': 'https' },
            })
            const body = await response.text()
            expect(body).toContain('https://public.example.com/docs/getting-started')
          })

          await test.step('CLI-SERVE-STATIC-024: generated routes win over public-dir files', async () => {
            const llmsBody = await (await fetch(`${server.url}/llms.txt`)).text()
            expect(llmsBody).not.toContain('STATIC FILE LLMS SENTINEL')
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
