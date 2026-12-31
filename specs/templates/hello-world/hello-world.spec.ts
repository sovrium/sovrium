/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { captureCliCommand, startCliWithConfigFile } from '@/specs/fixtures/cli'
import { expect, test } from '@/specs/fixtures/hermetic'
import { templateConfig, templatePath } from '@/specs/fixtures/templates'
import { projectNotes } from '@/specs/helpers/project-notes'
import type { CliServerResult } from '@/specs/fixtures/types'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the Hello World template (the first page after init)
 *
 * Source: docs/user-stories/template-apps/hello-world/stories.md
 *
 * These specs boot the template's own `app.yaml` and read the one page it serves: every line
 * asserted here is the template's own copy. That `sovrium init` copies the template is proven by
 * the CLI's own specs.
 */

const YAML_PATH = templateConfig('hello-world')

const HEADING = 'Your app is running.'

/** The file the first page is written in, as the page names it. */
const PAGE_FILE = 'config/pages/home.yaml'

/** The lines of that file the code block shows: the lines that are the page. */
const PAGE_LINES = [
  'name: home',
  'path: /',
  'components:',
  'type: text',
  'element: h1',
  `content: ${HEADING}`,
] as const

/** `#e9ebee`, the dark scheme's foreground. */
const DARK_INK = 'rgb(233, 235, 238)'

interface BootedApp {
  readonly server: CliServerResult
  readonly url: string
  readonly dataDir: string
}

/** Boot the template's config on a private data directory; it has nothing to seed. */
async function bootTemplate(configPath: string): Promise<BootedApp> {
  const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-template-hello-world-'))
  const env: Record<string, string> = {
    SOVRIUM_DATA_DIR: dataDir,
    DATABASE_URL: `file:${join(dataDir, 'database.db')}`,
  }
  const server = await startCliWithConfigFile(configPath, { port: 0, dataDir, env })
  return { server, url: server.url, dataDir }
}

async function shutdown(app: BootedApp | undefined): Promise<void> {
  if (app === undefined) return
  await app.server.cleanup()
  await rm(app.dataDir, { recursive: true, force: true })
}

/**
 * The notes a project scaffolded from this template receives (its brief, then
 * `PRODUCT.md`). `sovrium init` renders them from the template's config and
 * prose, so they are read from a scaffold, never from a file in the template
 * tree.
 */
async function scaffoldedNotes(): Promise<string> {
  const workspace = await mkdtemp(join(tmpdir(), 'sovrium-template-hello-world-init-'))
  try {
    const target = join(workspace, 'app')
    const { exitCode, stderr } = await captureCliCommand('init', [
      target,
      '--template',
      'hello-world',
    ])
    expect(exitCode, stderr).toBe(0)
    return await projectNotes(target)
  } finally {
    await rm(workspace, { recursive: true, force: true })
  }
}

/** The code block holding the page's own lines. */
const pageCode = (page: Page) =>
  page.locator('[data-component-type="code"]').filter({ hasText: `content: ${HEADING}` })

/** The colour the heading is inked in. */
const headingInk = (page: Page): Promise<string> =>
  page.getByRole('heading', { level: 1 }).evaluate((h1) => getComputedStyle(h1).color)

/** How many times a phrase is printed on the page, case-insensitively. */
async function timesPrinted(page: Page, phrase: string): Promise<number> {
  const text = (await page.locator('body').innerText()).toLowerCase()
  return text.split(phrase.toLowerCase()).length - 1
}

test.describe('US-TEMPLATE-HELLO-WORLD-001: The first page after init', () => {
  let app: BootedApp | undefined

  test.beforeAll(async () => {
    test.setTimeout(180_000)
    app = await bootTemplate(YAML_PATH)
  })

  test.afterAll(async () => {
    await shutdown(app)
  })

  const url = (): string => {
    if (app === undefined) throw new Error('the template did not boot')
    return app.url
  }

  test(
    'APP-TEMPLATE-HELLO-WORLD-001: validates, boots, and serves its first page',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template config as scaffolded
      // WHEN: it is validated
      const validated = await captureCliCommand('validate', [YAML_PATH])

      // THEN: it validates, and the booted app serves its first page to a visitor
      expect(validated.exitCode).toBe(0)
      const response = await page.goto(`${url()}/`)
      expect(response?.status()).toBe(200)
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(HEADING)
    }
  )

  test(
    'APP-TEMPLATE-HELLO-WORLD-002: the first page says it runs and shows the lines that are the page',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a developer who has just booted the app
      // WHEN: they open it
      await page.goto(`${url()}/`)

      // THEN: a status line says it runs, and what it is built with
      const body = page.locator('body')
      await expect(body).toContainText(/Running on/)
      await expect(body).toContainText(/built with Sovrium/i)

      // AND: the page names the file that is the page and what to do with it
      await expect(body).toContainText(`This page is ${PAGE_FILE}`)
      await expect(body).toContainText(/Change the heading there and save/)

      // AND: a code block shows the lines of that file that are the page
      const code = pageCode(page)
      await expect(code).toHaveCount(1)
      const written = await readFile(templatePath('hello-world', PAGE_FILE), 'utf-8')
      for (const line of PAGE_LINES) {
        await expect(code, line).toContainText(line)
        expect(written, `${PAGE_FILE} does not hold the line the page shows`).toContain(line)
      }
    }
  )

  test(
    'APP-TEMPLATE-HELLO-WORLD-003: the first page offers two next steps and says when it goes away',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a developer on the first page
      await page.goto(`${url()}/`)

      // WHEN: they look for what to do next
      const nextSteps = page.getByRole('navigation', { name: 'Next steps' })

      // THEN: exactly two links, the documentation and the templates, both leaving for the web
      const links = nextSteps.getByRole('link')
      await expect(links).toHaveCount(2)
      await expect(links.nth(0)).toContainText('Read the documentation')
      await expect(links.nth(1)).toContainText('Start from a template')
      for (const index of [0, 1]) {
        expect(await links.nth(index).getAttribute('href')).toMatch(/^https:\/\//)
      }

      // AND: the page says it disappears once a page of their own lands at /
      await expect(page.locator('body')).toContainText(
        'This page goes away as soon as you write your own page at /'
      )

      // AND: no button that does nothing is left on the page
      await expect(page.locator('[data-component-type="button"], body button')).toHaveCount(0)
    }
  )

  test(
    'APP-TEMPLATE-HELLO-WORLD-004: the first page follows the system colour scheme and names Sovrium once',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a developer whose system is set to the dark scheme
      await page.emulateMedia({ colorScheme: 'dark' })

      // WHEN: they open the first page
      await page.goto(`${url()}/`)
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()

      // THEN: the heading reads in the dark scheme's ink
      expect(await headingInk(page)).toBe(DARK_INK)

      // AND: "Built with Sovrium" is printed once, not in a subtitle and a badge both
      expect(await timesPrinted(page, 'Built with Sovrium')).toBe(1)
    }
  )

  test(
    'APP-TEMPLATE-HELLO-WORLD-005: a route that does not exist yet says how to add it',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a developer who types a route they have not written yet
      // WHEN: they open /about
      const response = await page.goto(`${url()}/about`)

      // THEN: the server answers 404
      expect(response?.status()).toBe(404)

      // AND: the page says how to add it: a file for the page, and its line in app.yaml
      const body = page.locator('body')
      await expect(page.getByRole('heading', { level: 1 })).toContainText('Nothing at')
      await expect(body).toContainText('config/pages/')
      await expect(body).toContainText('path:')
      await expect(body).toContainText('app.yaml')

      // AND: it links back to the start
      const back = page.getByRole('link', { name: /back to the start/i })
      await expect(back).toHaveAttribute('href', '/')
    }
  )

  test(
    'APP-TEMPLATE-HELLO-WORLD-006: the missing-route page names the route asked for',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a developer who types a route they have not written yet
      // WHEN: they open /about
      await page.goto(`${url()}/about`)

      // THEN: the heading names that route
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Nothing at /about yet.')
    }
  )

  test(
    'APP-TEMPLATE-HELLO-WORLD-007: the scaffolded notes start the app with sovrium dev, which reloads on save',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the notes a project scaffolded from this template receives
      // WHEN: a developer (or their assistant) reads how to run it locally
      const notes = await scaffoldedNotes()

      // THEN: they name the dev loop, so a saved edit reloads the page
      expect(notes).toContain('sovrium dev app.yaml')

      // AND: they never tell them to restart after an edit
      expect(notes).not.toMatch(/edit the config, restart/i)
    }
  )

  test(
    'APP-TEMPLATE-HELLO-WORLD-REGRESSION: the first-run storyline runs end to end',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      await test.step('APP-TEMPLATE-HELLO-WORLD-001: the template validates and serves its first page', async () => {
        expect((await captureCliCommand('validate', [YAML_PATH])).exitCode).toBe(0)
        await page.goto(`${url()}/`)
        await expect(page.getByRole('heading', { level: 1 })).toHaveText(HEADING)
      })

      await test.step('APP-TEMPLATE-HELLO-WORLD-002: the lines that are the page', async () => {
        await expect(pageCode(page)).toContainText(`content: ${HEADING}`)
      })

      await test.step('APP-TEMPLATE-HELLO-WORLD-003: two next steps', async () => {
        await expect(
          page.getByRole('navigation', { name: 'Next steps' }).getByRole('link')
        ).toHaveCount(2)
      })

      await test.step('APP-TEMPLATE-HELLO-WORLD-004: the dark scheme', async () => {
        await page.emulateMedia({ colorScheme: 'dark' })
        await page.goto(`${url()}/`)
        expect(await headingInk(page)).toBe(DARK_INK)
        expect(await timesPrinted(page, 'Built with Sovrium')).toBe(1)
      })

      await test.step('APP-TEMPLATE-HELLO-WORLD-005: a missing route', async () => {
        const missing = await page.goto(`${url()}/about`)
        expect(missing?.status()).toBe(404)
        await expect(page.getByRole('link', { name: /back to the start/i })).toHaveAttribute(
          'href',
          '/'
        )
      })

      await test.step('APP-TEMPLATE-HELLO-WORLD-006: the missing route named', async () => {
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Nothing at /about yet.')
      })

      await test.step('APP-TEMPLATE-HELLO-WORLD-007: the scaffolded notes name sovrium dev', async () => {
        expect(await scaffoldedNotes()).toContain('sovrium dev app.yaml')
      })
    }
  )
})
