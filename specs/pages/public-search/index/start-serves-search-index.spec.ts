/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import { startCliWithConfigFile } from '@/specs/fixtures/cli'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Public-pages Search — Start serves search index
 *
 * Source: docs/user-stories/as-developer/pages/public-search/index.md
 * User Story: US-PAGES-PUBLIC-SEARCH-004
 */

const schemaWithPageSearch = {
  name: 'test-app',
  pages: [
    {
      id: 'home',
      name: 'home',
      path: '/',
      components: [
        { type: 'search-input', scope: 'page' },
        { type: 'text', element: 'h1', content: 'Welcome content with unique words for search' },
      ],
    },
  ],
}

/**
 * A handbook whose page search box is declared only for wide screens, under
 * the page container's `responsive.lg.children`; narrow screens get a link to
 * the table of contents instead (APP-PUBLIC-SEARCH-START-006).
 */
const schemaWithBreakpointPageSearch = {
  name: 'test-app',
  pages: [
    {
      id: 'home',
      name: 'home',
      path: '/',
      components: [
        {
          type: 'container',
          responsive: {
            mobile: {
              children: [{ type: 'link', href: '/contents', content: 'Table of contents' }],
            },
            lg: { children: [{ type: 'search-input', scope: 'page' }] },
          },
        },
        { type: 'text', element: 'h1', content: 'Remote work policy for the Northwind team' },
      ],
    },
  ],
}

/**
 * An app folder the way `sovrium init` leaves one: `app.yaml` beside a
 * `public/` directory holding the app's own assets, and a separate data
 * directory for the database. The page-scoped search box is what makes the
 * server build a search index at start.
 */
const HANDBOOK_APP = `name: northwind-handbook
pages:
  - name: home
    path: /
    components:
      - type: search-input
        scope: page
      - type: text
        element: h1
        content: Travel and expense policy for the Northwind team
`

interface AppFolder {
  readonly dir: string
  readonly configPath: string
  readonly publicDir: string
  readonly dataDir: string
}

async function makeAppFolder(): Promise<AppFolder> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-search-app-'))
  const configPath = join(dir, 'app.yaml')
  const publicDir = join(dir, 'public')
  const dataDir = join(dir, '.sovrium')
  await writeFile(configPath, HANDBOOK_APP, 'utf-8')
  await mkdir(publicDir, { recursive: true })
  await writeFile(join(publicDir, 'robots.txt'), 'User-agent: *\nAllow: /\n', 'utf-8')
  await mkdir(dataDir, { recursive: true })
  return { dir, configPath, publicDir, dataDir }
}

/** Every file path under `root`, relative to it. */
async function filesUnder(root: string): Promise<readonly string[]> {
  const entries = await readdir(root, { recursive: true, withFileTypes: true })
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(root.length + 1))
}

test.describe('US-PAGES-PUBLIC-SEARCH-004: Start serves search index', () => {
  test(
    'APP-PUBLIC-SEARCH-START-001: GET /sovrium-search/index.json returns 200 with JSON content-type',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a running sovrium server with a page-scoped `search-input` component in the schema
      await startServerWithSchema(schemaWithPageSearch)

      // WHEN: requesting the search index endpoint
      const response = await page.request.get('/sovrium-search/index.json')

      // THEN: server responds 200 with JSON content-type and parseable body.
      expect(response.status()).toBe(200)
      expect(response.headers()['content-type'] ?? '').toMatch(/application\/json/)
      const bodyText = await response.text()
      expect(() => JSON.parse(bodyText)).not.toThrow()
    }
  )

  test(
    'APP-PUBLIC-SEARCH-START-002: response JSON has pages array with url/title/excerptText per entry',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a running server with a page-scoped `search-input` component
      await startServerWithSchema(schemaWithPageSearch)

      // WHEN: requesting the search index
      const response = await page.request.get('/sovrium-search/index.json')
      const body = (await response.json()) as {
        pages?: readonly { url: string; title: string; excerptText: string }[]
      }

      // THEN: the shape conforms to the documented contract
      expect(body.pages).toBeInstanceOf(Array)
      expect(body.pages!.length).toBeGreaterThanOrEqual(1)

      const first = body.pages![0]
      expect(typeof first?.url).toBe('string')
      expect(typeof first?.title).toBe('string')
      expect(typeof first?.excerptText).toBe('string')
    }
  )

  test(
    'APP-PUBLIC-SEARCH-START-003: GET /sovrium-search/runtime.js returns 200 with JS content-type',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a running server with a page-scoped `search-input` component
      await startServerWithSchema(schemaWithPageSearch)

      // WHEN: requesting the client runtime
      const response = await page.request.get('/sovrium-search/runtime.js')

      // THEN: server responds 200 with a JS content type
      expect(response.status()).toBe(200)
      expect(response.headers()['content-type'] ?? '').toMatch(
        /(application|text)\/(javascript|x-javascript)/
      )
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PUBLIC-SEARCH-START-REGRESSION: start serves both index.json and runtime.js with expected shapes',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // This story starts and stops its own CLI servers, so it runs before the
      // fixture server the next story boots: the CLI refuses a second server.
      {
        const { app, before } =
          await test.step('APP-PUBLIC-SEARCH-START-REGRESSION-2: an author starts an app twice and its folder holds only what they wrote, while search works', async () => {
            const app = await makeAppFolder()
            const before = await filesUnder(app.publicDir)
            return { app, before }
          })

        try {
          await test.step('APP-PUBLIC-SEARCH-START-004: the app folder is untouched while the index is served', async () => {
            const server = await startCliWithConfigFile(app.configPath, {
              port: 0,
              dataDir: app.dataDir,
            })
            try {
              const response = await fetch(`${server.url}/sovrium-search/index.json`)
              expect(response.status).toBe(200)
              expect(await filesUnder(app.publicDir)).toEqual(before)
            } finally {
              await server.cleanup()
            }
          })

          await test.step('APP-PUBLIC-SEARCH-START-005: a second start rebuilds the index under the data directory', async () => {
            const server = await startCliWithConfigFile(app.configPath, {
              port: 0,
              dataDir: app.dataDir,
            })
            try {
              const served = await (await fetch(`${server.url}/sovrium-search/index.json`)).text()
              expect(served).toContain('Travel and expense policy')
              const indexFiles = (await filesUnder(app.dataDir)).filter((file) =>
                file.endsWith(join('sovrium-search', 'index.json'))
              )
              expect(indexFiles).toHaveLength(1)
              expect(await filesUnder(app.publicDir)).toEqual(before)
            } finally {
              await server.cleanup()
            }
          })
        } finally {
          await rm(app.dir, { recursive: true, force: true })
        }
      }

      // GIVEN: a running server with a page-scoped `search-input` component in the schema
      await startServerWithSchema(schemaWithPageSearch)

      await test.step('APP-PUBLIC-SEARCH-START-001: GET /sovrium-search/index.json returns 200 + JSON', async () => {
        const response = await page.request.get('/sovrium-search/index.json')
        expect(response.status()).toBe(200)
        expect(response.headers()['content-type'] ?? '').toMatch(/application\/json/)
      })

      await test.step('APP-PUBLIC-SEARCH-START-002: the index body conforms to { pages: [{ url, title, excerptText }] }', async () => {
        const response = await page.request.get('/sovrium-search/index.json')
        const body = (await response.json()) as {
          pages: readonly { url: string; title: string; excerptText: string }[]
        }
        expect(body.pages.length).toBeGreaterThanOrEqual(1)
        expect(typeof body.pages[0]?.url).toBe('string')
      })

      await test.step('APP-PUBLIC-SEARCH-START-003: GET /sovrium-search/runtime.js returns 200 + JS payload', async () => {
        const response = await page.request.get('/sovrium-search/runtime.js')
        expect(response.status()).toBe(200)
        expect(response.headers()['content-type'] ?? '').toMatch(
          /(application|text)\/(javascript|x-javascript)/
        )
      })

      {
        await test.step('APP-PUBLIC-SEARCH-START-REGRESSION-3: a page search box declared for one screen size gets its search index — APP-PUBLIC-SEARCH-START-006: the index is built and served for a breakpoint search box', async () => {
          await startServerWithSchema(schemaWithBreakpointPageSearch, { freshDatabase: true })
          const response = await page.request.get('/sovrium-search/index.json')
          expect(response.status()).toBe(200)
          expect(await response.text()).toContain('Remote work policy')
        })
      }
    }
  )

  // ── The index is a runtime artefact, never written into the app's source ──

  test(
    'APP-PUBLIC-SEARCH-START-004: starting an app leaves its own folder untouched while the search index is served',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: an app folder with its own `public/` assets and a page search box
      const app = await makeAppFolder()
      const before = await filesUnder(app.dir)
      const server = await startCliWithConfigFile(app.configPath, { port: 0, dataDir: app.dataDir })
      try {
        // WHEN: the running server is asked for the search index
        const response = await fetch(`${server.url}/sovrium-search/index.json`)

        // THEN: the index is served, and it indexes the page
        expect(response.status).toBe(200)
        expect(await response.text()).toContain('Travel and expense policy')

        // AND: the app's own assets are still served from its folder
        expect((await fetch(`${server.url}/robots.txt`)).status).toBe(200)

        // AND: nothing was written into the app's `public/` folder — the
        // folder an author commits and `sovrium build` ships
        expect(existsSync(join(app.publicDir, 'sovrium-search'))).toBe(false)
        const after = (await filesUnder(app.dir)).filter((file) => !file.startsWith('.sovrium'))
        expect(after).toEqual(before.filter((file) => !file.startsWith('.sovrium')))
      } finally {
        await server.cleanup()
        await rm(app.dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'APP-PUBLIC-SEARCH-START-005: the search index a server builds at start is written under its data directory, beside the database',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: the same app folder, started with its data directory
      const app = await makeAppFolder()
      const server = await startCliWithConfigFile(app.configPath, { port: 0, dataDir: app.dataDir })
      try {
        // WHEN: the server has started
        const served = await (await fetch(`${server.url}/sovrium-search/index.json`)).text()

        // THEN: the served index is a file under the data directory
        const indexFiles = (await filesUnder(app.dataDir)).filter((file) =>
          file.endsWith(join('sovrium-search', 'index.json'))
        )
        expect(indexFiles).toHaveLength(1)
        const stored = await readFile(join(app.dataDir, indexFiles[0]!), 'utf-8')
        expect(stored).toBe(served)

        // AND: the runtime beside it
        expect(
          (await filesUnder(app.dataDir)).some((file) =>
            file.endsWith(join('sovrium-search', 'runtime.js'))
          )
        ).toBe(true)
      } finally {
        await server.cleanup()
        await rm(app.dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'APP-PUBLIC-SEARCH-START-006: a page search box declared for one screen size makes the server build and serve the search index',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a handbook whose page search box is declared only for wide
      // screens, under a breakpoint's children
      await startServerWithSchema(schemaWithBreakpointPageSearch)

      // WHEN: the search box asks the server for the search index
      const response = await page.request.get('/sovrium-search/index.json')

      // THEN: the index is served, and it indexes the handbook page
      expect(response.status()).toBe(200)
      expect(await response.text()).toContain('Remote work policy')
    }
  )
})
