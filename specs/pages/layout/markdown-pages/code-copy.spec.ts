/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { ServerFixtures } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for docs code-block chrome + copy button
 *
 * User Story: US-PAGES-LAYOUT-MARKDOWN-PAGES-011
 * Source: src/presentation/render/markdown/markdown-page-resolver.ts (`composeMarkdownHtml`)
 *
 * ## What these four specs hold
 *
 * A docs fence and a config `code` component are the same artifact to a reader, so both are
 * server-rendered as a `<figure data-code-frame>` with a header
 * (US-PAGES-LAYOUT-CONTENT-BLOCKS-008).
 *
 * These specs hold the docs fence to that SAME frame:
 *
 *   - -095: the frame exists and the copy button lives in its header, not inside the `.shiki` code
 *   surface;
 *   - -096: clicking that header button still copies the fence source;
 *   - -141: a fence with no explicit title gets a filename derived from its
 *     language, and a `title=` fence attribute overrides that default;
 *   - -142: the frame and its button are SERVER-rendered, and exactly one
 *     button survives hydration.
 *
 * ### The duplicate-button hazard -142 guards
 *
 * A client script appending its own button beside the SSR one would give every fence two adjacent
 * identical controls, and a screen-reader user hearing "Copy, Copy". -142 is what notices it.
 */

/** One TypeScript fence — the minimal docs article that still has a code block. */
const CODE_PAGE = {
  name: 'code-copy-app',
  pages: [
    {
      id: '1',
      name: 'code',
      path: '/code',
      components: [],
      markdown: {
        content:
          '# Code\n\n```typescript\nexport const greet = (name: string): string => `Hi ${name}`\n```\n',
        layout: 'prose' as const,
      },
    },
  ],
} as const

/**
 * A realistic docs page: the four fence shapes a Sovrium article actually
 * contains — a config file, a shell command, a TypeScript config, an explicitly
 * titled YAML fragment — plus a tagless fence, which is the case that breaks any
 * "every block has a header" claim built only on a language map.
 */
const FENCE_HEADER_PAGE = {
  name: 'fence-header-app',
  pages: [
    {
      id: '1',
      name: 'guide',
      path: '/guide',
      components: [],
      markdown: {
        content: [
          '# Getting started',
          '',
          '```yaml',
          'name: hello-world',
          '```',
          '',
          '```bash',
          'sovrium start app.yaml',
          '```',
          '',
          '```typescript',
          "export default { name: 'hello-world' }",
          '```',
          '',
          '```yaml title=partial.yaml',
          'pages:',
          '  - path: /',
          '```',
          '',
          '```',
          'no language tag at all',
          '```',
          '',
        ].join('\n'),
        layout: 'prose' as const,
      },
    },
  ],
} as const

/**
 * Bodies for APP-PAGES-MARKDOWN-141/142, hoisted to module scope so the
 * @regression test runs the SAME assertions as each @spec instead of a
 * paraphrase. Each boots its own schema, which is what a regression step is
 * allowed to do.
 */
interface SpecContext {
  readonly startServerWithSchema: ServerFixtures['startServerWithSchema']
  readonly page: Page
}

const runMarkdown141 = async ({
  startServerWithSchema,
  page,
}: Pick<SpecContext, 'startServerWithSchema' | 'page'>): Promise<void> => {
  // GIVEN: a docs article holding the fence shapes a real Sovrium page uses
  await startServerWithSchema(FENCE_HEADER_PAGE)

  // WHEN: a reader visits the article
  await page.goto('/guide')

  // THEN: every fence is framed — including the tagless one. Most fences carry no filename, and a
  // header on some of them only would look unfinished, so the language map has to give all of them
  // one mechanically.
  const frames = page.locator('figure[data-code-frame]')
  await expect(frames).toHaveCount(5)

  // AND: a `yaml` fence is named after the file a reader is meant to paste
  // it into. This is the whole point of deriving a default: a config snippet
  // with no header tells the reader what to write but never where.
  await expect(frames.nth(0).locator('[data-code-filename]')).toHaveText('app.yaml')

  // AND: a `bash` fence is a terminal session, not a file — a header reading
  // `app.sh` would tell the reader to save a file they are meant to run
  await expect(frames.nth(1).locator('[data-code-terminal]')).toContainText('terminal')

  // AND: a `typescript` fence names the TypeScript config entry point
  await expect(frames.nth(2).locator('[data-code-filename]')).toHaveText('app.ts')

  // AND — the escape hatch — an explicit `title=` beats the derived default.
  // A YAML *fragment* headed `app.yaml` over-claims: pasting it wholesale
  // replaces the reader's config instead of extending it. `title=` is how an
  // author says so, and it must win.
  await expect(frames.nth(3).locator('[data-code-filename]')).toHaveText('partial.yaml')

  // AND: the tagless fence still gets a non-empty header rather than an empty
  // bar. A blank header bar reads as a rendering bug, so a fence the map
  // cannot name must fall back to something, not to nothing.
  await expect(frames.nth(4).locator('[data-code-filename], [data-code-terminal]')).toHaveText(/\S/)
}

const runMarkdown142 = async ({
  startServerWithSchema,
  page,
}: Pick<SpecContext, 'startServerWithSchema' | 'page'>): Promise<void> => {
  // GIVEN: a markdown page with one highlighted code block
  await startServerWithSchema(CODE_PAGE)

  // WHEN: the raw server response is read, with no browser and no JavaScript
  const html = await (await page.request.get('/code')).text()

  // THEN: the chrome is already in the markup. A reader with scripts blocked, a crawler and the
  // SSR-built search index all see it, as they see the config-side frame (APP-PAGES-CONTENT-041).
  expect(html).toContain('data-code-frame')
  expect(html).toContain('<figcaption')

  // AND: the button itself is server-rendered, wired to the same delegated
  // handler the config renderer uses. `data-copy-code` is that contract —
  // the delegated `copyCodeScript` keys on it — so its presence in the raw
  // response is the difference between an SSR affordance and a placeholder
  // waiting for a script to arrive.
  expect(html).toContain('data-copy-code')

  // WHEN: the same page is loaded in a browser, with scripts running
  await page.goto('/code')

  // THEN: there is still exactly ONE copy button. A second, identical control on an SSR-framed
  // fence would give docs readers two adjacent buttons and a screen-reader user "Copy, Copy".
  await expect(page.getByRole('button', { name: /copy/i })).toHaveCount(1)
}

test.describe('US-PAGES-LAYOUT-MARKDOWN-PAGES-011: code copy', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-MARKDOWN-095: a docs fence renders inside a code frame whose header holds the copy button',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a markdown page with a highlighted code block
      await startServerWithSchema(CODE_PAGE)

      // WHEN: the page renders
      await page.goto('/code')

      // THEN: the fence wears the same frame a config `code` component does —
      // one `<figure data-code-frame>` with a header naming the block
      const frame = page.locator('figure[data-code-frame]')
      await expect(frame).toHaveCount(1)
      const header = frame.locator('[data-slot="code-block-header"]')
      await expect(header).toHaveCount(1)
      await expect(header).toHaveText(/\S/)

      // AND: the highlighted surface is INSIDE that frame — the frame wraps the
      // code, it is not a detached bar rendered next to it
      await expect(frame.locator('pre.shiki')).toHaveCount(1)

      // AND: the copy button lives in the header. This is the assertion this
      // test exists for: a button INSIDE `pre.shiki`, absolutely positioned over the first line of
      // code, would cover on a narrow viewport the very tokens the reader is trying to read.
      await expect(header.getByRole('button', { name: /copy/i })).toBeVisible()
      await expect(page.locator('pre.shiki button')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-MARKDOWN-096: clicking the header copy button copies the fence source to the clipboard',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, context }) => {
      // GIVEN: clipboard permission granted and a highlighted code block
      await context.grantPermissions(['clipboard-read', 'clipboard-write'])
      await startServerWithSchema(CODE_PAGE)
      await page.goto('/code')

      // Read back whatever the frame's header actually says, so the exclusion
      // assertion below can never go vacuous by asserting the absence of a
      // string the derived-filename map stopped producing.
      const frame = page.locator('figure[data-code-frame]')
      const headerText = (
        await frame.locator('[data-code-filename], [data-code-terminal]').innerText()
      ).trim()
      expect(headerText.length, 'the frame header must not be empty').toBeGreaterThan(0)

      // WHEN: the reader clicks the copy button in the frame's header
      await frame.getByRole('button', { name: /copy/i }).click()

      // THEN: the code source is on the clipboard
      const clipboard = await page.evaluate(() => navigator.clipboard.readText())
      expect(clipboard).toContain('export const greet')

      // AND: the header's own text is NOT. The header puts the filename inside the frame, and a
      // renderer that naively copies the frame's textContent would paste the file's name as a stray
      // first line of the file's own contents — the guarantee APP-PAGES-CONTENT-040 makes for a
      // named block.
      expect(clipboard).not.toContain(headerText)
    }
  )

  test(
    'APP-PAGES-MARKDOWN-141: a fence header names the file from the fence language, and `title=` overrides it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a docs article holding the fence shapes a real Sovrium page uses
      // WHEN: a reader visits the article
      // THEN: every fence is framed — including the tagless one
      await runMarkdown141({ startServerWithSchema, page })
      // The workflow ends with every fence header carrying a non-empty name.
      await expect(page.locator('[data-code-filename], [data-code-terminal]').first()).toHaveText(
        /\S/
      )
    }
  )

  test(
    'APP-PAGES-MARKDOWN-142: the docs fence frame is server-rendered, and hydration leaves exactly one copy button',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a markdown page with one highlighted code block
      // WHEN: the raw server response is read, with no browser and no JavaScript
      // THEN: the chrome is already in the markup
      await runMarkdown142({ startServerWithSchema, page })
      // The workflow ends with exactly one copy control after hydration.
      await expect(page.getByRole('button', { name: /copy/i })).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-MARKDOWN-058: a fence copy button carries data-copied while confirming, and copies the source without title or drawn signs',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, context }) => {
      // GIVEN: an upgrade note whose diff fence names the file it changes
      await context.grantPermissions(['clipboard-read', 'clipboard-write'])
      const source = ' name: my-app\n-version: 1\n+version: 2'
      await startServerWithSchema({
        name: 'code-copy-app',
        pages: [
          {
            id: '1',
            name: 'upgrade',
            path: '/upgrade',
            components: [],
            markdown: {
              content: '# Upgrade\n\n```diff title=app.yaml\n' + source + '\n```\n',
              layout: 'prose',
            },
          },
        ],
      })
      await page.goto('/upgrade')
      const copyButton = page.locator('[data-slot="code-block-copy-button"]')
      await expect(copyButton).toHaveCount(1)
      await expect(copyButton).not.toHaveAttribute('data-copied', /.*/)

      // WHEN: the reader copies the fence
      await copyButton.click()

      // THEN: the button carries the confirmed state, then lets it go
      await expect(copyButton).toHaveAttribute('data-copied', /.*/)
      await expect(copyButton).not.toHaveAttribute('data-copied', /.*/, { timeout: 10_000 })

      // AND: the clipboard holds the fence exactly as written — the `+`/`-`
      // signs the frame draws as markers come back as text, and the title in the
      // header does not ride along
      const clipboard = await page.evaluate(() => navigator.clipboard.readText())
      expect(clipboard.trimEnd()).toBe(source)
      expect(clipboard).not.toContain('app.yaml')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-MARKDOWN-CODE-COPY-REGRESSION: copy a highlighted code block via its copy button',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page, context }) => {
      await context.grantPermissions(['clipboard-read', 'clipboard-write'])
      await startServerWithSchema(CODE_PAGE)
      await page.goto('/code')

      await test.step('APP-PAGES-MARKDOWN-095: a copy button is reachable on the code block', async () => {
        await expect(page.locator('pre.shiki').first()).toBeVisible()
        await expect(page.getByRole('button', { name: /copy/i })).toHaveCount(1)
      })

      await test.step('APP-PAGES-MARKDOWN-096: clicking copies the code to the clipboard', async () => {
        await page.getByRole('button', { name: /copy/i }).click()
        const clipboard = await page.evaluate(() => navigator.clipboard.readText())
        expect(clipboard).toContain('export const greet')
      })

      await test.step('APP-PAGES-MARKDOWN-141: a fence header names the file from its language, and title= overrides it', async () => {
        await runMarkdown141({ startServerWithSchema, page })
      })

      await test.step('APP-PAGES-MARKDOWN-142: the fence frame is server-rendered and hydration leaves exactly one copy button', async () => {
        await runMarkdown142({ startServerWithSchema, page })
      })

      // ── Story: the Code Block copy state on a diff fence ──
      {
        await test.step('APP-PAGES-MARKDOWN-058: a fence copy button carries data-copied and copies the source as written', async () => {
          const source = ' name: my-app\n-version: 1\n+version: 2'
          await startServerWithSchema(
            {
              name: 'code-copy-app',
              pages: [
                {
                  id: '1',
                  name: 'upgrade',
                  path: '/upgrade',
                  components: [],
                  markdown: {
                    content: '# Upgrade\n\n```diff title=app.yaml\n' + source + '\n```\n',
                    layout: 'prose',
                  },
                },
              ],
            },
            { freshDatabase: true }
          )
          await context.grantPermissions(['clipboard-read', 'clipboard-write'])
          await page.goto('/upgrade')
          const copyButton = page.locator('[data-slot="code-block-copy-button"]')
          await copyButton.click()
          await expect(copyButton).toHaveAttribute('data-copied', /.*/)
          const clipboard = await page.evaluate(() => navigator.clipboard.readText())
          expect(clipboard.trimEnd()).toBe(source)
          expect(clipboard).not.toContain('app.yaml')
        })
      }
    }
  )
})
