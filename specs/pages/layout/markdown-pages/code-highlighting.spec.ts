/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

/**
 * E2E Tests for Shiki SSR code highlighting in markdown
 *
 * Notes on test bodies:
 *   These specs target the Shiki SSR highlighting layer
 *   (US-PAGES-LAYOUT-MARKDOWN-PAGES-003, cluster 2). Shiki runs in
 *   presentation/infrastructure (it is async + loads grammars/themes), splices
 *   tokenized output into the renderer's code-block placeholders, then the
 *   composed HTML passes through the canonical `sanitizeRichTextHTML`.
 *
 *   Critical invariant: Shiki MUST emit class / CSS-variable-based markup
 *   (not inline `style`). The sanitizer allowlist permits `class` on
 *   `pre`/`code`/`span` but DROPS `style`, so class-based output survives while
 *   any inline `style` would be stripped (defeating coloring). 052/053 assert
 *   exactly this boundary.
 */

test.describe('US-PAGES-LAYOUT-MARKDOWN-PAGES-004: code highlighting', () => {
  test(
    'APP-PAGES-MARKDOWN-050: a known-language fenced block is syntax-highlighted into token spans',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a markdown page with a TypeScript fenced code block + a theme
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'code',
            path: '/code',
            components: [],
            markdown: {
              content:
                '# Code\n\n```typescript\nexport const greet = (name: string): string => `Hi ${name}`\n```\n',
              layout: 'prose',
            },
          },
        ],
      })

      // WHEN: the page renders
      await page.goto('/code')
      const article = page.locator('[data-component="markdown"], article')
      await expect(article).toBeVisible()

      // THEN: the code block is tokenized into multiple highlighted <span>s
      // (Shiki splits the source into per-token spans), and the source text is
      // preserved.
      const code = article.locator('pre code')
      await expect(code).toContainText('export const greet')
      await expect(code.locator('span')).not.toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-MARKDOWN-051: an unknown language degrades to a plain escaped code block',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a fenced block tagged with a language Shiki has no grammar for
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'unknown',
            path: '/unknown',
            components: [],
            markdown: {
              content: '# Unknown\n\n```not-a-real-language\nfoo bar baz\n```\n',
              layout: 'prose',
            },
          },
        ],
      })

      // WHEN: the page renders
      await page.goto('/unknown')
      const article = page.locator('[data-component="markdown"], article')
      await expect(article).toBeVisible()

      // THEN: the block degrades gracefully to <pre><code> with verbatim content
      // (no 500, no crash) — the source survives even without a grammar.
      const code = article.locator('pre code')
      await expect(code).toBeVisible()
      await expect(code).toContainText('foo bar baz')
    }
  )

  test(
    'APP-PAGES-MARKDOWN-052: highlighted token spans survive sanitizeRichTextHTML',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a highlighted TypeScript block
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'survives',
            path: '/survives',
            components: [],
            markdown: {
              content: '# Survives\n\n```typescript\nconst x: number = 42\n```\n',
              layout: 'prose',
            },
          },
        ],
      })

      // WHEN: the page renders (output has passed through the canonical sanitizer)
      await page.goto('/survives')
      const article = page.locator('[data-component="markdown"], article')
      await expect(article).toBeVisible()

      // THEN: class-bearing token spans are retained — the sanitizer allowlist
      // keeps `class` on span/code/pre, so highlighting is not stripped.
      const classedSpans = article.locator('pre code span[class]')
      await expect(classedSpans.first()).toBeVisible()
      await expect(classedSpans).not.toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-MARKDOWN-053: highlighted code carries no inline style attribute',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a highlighted code block
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'nostyle',
            path: '/nostyle',
            components: [],
            markdown: {
              content: '# No Style\n\n```typescript\nlet count = 0\n```\n',
              layout: 'prose',
            },
          },
        ],
      })

      // WHEN: the page renders
      await page.goto('/nostyle')
      const article = page.locator('[data-component="markdown"], article')
      await expect(article).toBeVisible()

      // THEN: no element inside the code block carries an inline `style`
      // attribute — coloring is class/CSS-variable based (CSS-injection guard).
      const inlineStyled = article.locator('pre code [style], pre[style], pre code[style]')
      await expect(inlineStyled).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-MARKDOWN-054: a fence is highlighted with the default pair, github-light and github-dark',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an app with a fenced code block and no design of its own — no
      // config key chooses the code-block colours
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'themed',
            path: '/themed',
            components: [],
            markdown: {
              content: '# Themed\n\n```typescript\nconst port = 3000\n```\n',
              layout: 'prose',
            },
          },
        ],
      })

      // WHEN: the page renders
      await page.goto('/themed')
      const article = page.locator('[data-component="markdown"], article')
      await expect(article).toBeVisible()

      // THEN: the block is tagged with both halves of the default pair …
      const pre = article.locator('pre.shiki').first()
      await expect(pre).toBeVisible()
      await expect(pre).toHaveClass(/\bgithub-light\b/)
      await expect(pre).toHaveClass(/\bgithub-dark\b/)
    }
  )

  test(
    'APP-PAGES-MARKDOWN-055: highlighted code renders from a compiled binary in a clean temp dir',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a markdown page with a highlighted block — exercised under the
      // same server harness the compiled-binary @packaging tier reuses. This
      // @spec asserts the runtime behavior (Shiki grammars/themes resolve and
      // render); the binary-embedding smoke is run from a clean temp dir in the
      // packaging tier so embedded grammar/theme assets are proven present.
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'binary-code',
            path: '/binary-code',
            components: [],
            markdown: {
              content: '# Binary\n\n```typescript\nexport const VERSION = "0.5.3"\n```\n',
              layout: 'prose',
            },
          },
        ],
      })

      // WHEN: the page renders
      await page.goto('/binary-code')
      const article = page.locator('[data-component="markdown"], article')
      await expect(article).toBeVisible()

      // THEN: the code is highlighted (grammar + theme resolved at runtime),
      // proving the grammar/theme assets are reachable — the precondition the
      // compiled-binary embedding must preserve.
      const code = article.locator('pre code')
      await expect(code).toContainText('export const VERSION')
      await expect(code.locator('span[class]')).not.toHaveCount(0)
    }
  )

  // ── The shadcn/ui Code Block anatomy on fences (@spec) ──────────────
  //
  // A fence is drawn by the same frame as a `type: code` component
  // (APP-PAGES-CONTENT-060 … -067). The sanitizer strips every `data-*`
  // attribute, so these parts can only come from the frame splice that runs
  // after it.

  test(
    'APP-PAGES-MARKDOWN-056: a fence is drawn on the shadcn Code Block anatomy, its tokens inside one line part per source line',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a guide whose fence names the file it belongs in
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'guide',
            path: '/guide',
            components: [],
            markdown: {
              content:
                '# Serve the app\n\n```typescript title=server.ts\nconst port = 3000\nBun.serve({ port, fetch })\n```\n',
              layout: 'prose',
            },
          },
        ],
      })

      // WHEN: a reader opens the guide
      await page.goto('/guide')

      // THEN: the fence is a `code-block` frame at the default size and variant
      const block = page.locator('[data-slot="code-block"]')
      await expect(block).toHaveCount(1)
      await expect(block).toHaveAttribute('data-size', 'default')
      await expect(block).toHaveAttribute('data-variant', 'default')

      // AND: its header holds the title and the actions group with the copy button
      await expect(block.locator('[data-slot="code-block-title"]')).toHaveText('server.ts')
      await expect(
        block.locator(
          '[data-slot="code-block-header"] [data-slot="code-block-actions"] [data-slot="code-block-copy-button"]'
        )
      ).toHaveCount(1)

      // AND: the code holds one line part per source line, tokens inside
      const lines = block.locator(
        '[data-slot="code-block-content"] [data-slot="code-block-code"] [data-slot="code-block-line"]'
      )
      await expect(lines).toHaveCount(2)
      const contents = lines.locator('[data-slot="code-block-line-content"]')
      await expect(contents).toHaveText(['const port = 3000', 'Bun.serve({ port, fetch })'])
      await expect(contents.nth(0).locator('span[class*="tok-"]').first()).toBeVisible()

      // AND: the sanitizer boundary still holds — no inline style anywhere in it
      await expect(block.locator('[style]')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-MARKDOWN-057: a diff fence draws added and removed lines with a drawn sign rather than doubled text',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an upgrade note showing the line that changed in `app.yaml`
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'upgrade',
            path: '/upgrade',
            components: [],
            markdown: {
              content: '# Upgrade\n\n```diff\n name: my-app\n-version: 1\n+version: 2\n```\n',
              layout: 'prose',
            },
          },
        ],
      })

      // WHEN: a reader opens the note
      await page.goto('/upgrade')

      // THEN: the context line is default, then removed, then added
      const lines = page.locator('[data-slot="code-block-line"]')
      await expect(lines).toHaveCount(3)
      await expect(lines.nth(0)).toHaveAttribute('data-variant', 'default')
      await expect(lines.nth(1)).toHaveAttribute('data-variant', 'removed')
      await expect(lines.nth(2)).toHaveAttribute('data-variant', 'added')

      // AND: the sign is drawn by the line, and gone from its text
      const contents = lines.locator('[data-slot="code-block-line-content"]')
      await expect(contents.nth(1)).toHaveText('version: 1')
      await expect(contents.nth(2)).toHaveText('version: 2')
      const markers = await lines.evaluateAll((elements) =>
        elements.map((el) => getComputedStyle(el, '::after').content)
      )
      expect(markers[1], 'a removed line draws a minus sign').toBe('"−"')
      expect(markers[2], 'an added line draws a plus sign').toBe('"+"')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-MARKDOWN-CODE-HIGHLIGHTING-REGRESSION: Shiki highlighting, fallback, sanitizer survival, theming, and binary readiness end-to-end',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      test.setTimeout(180_000)

      const resetPublicSchema = async () => {
        await executeQuery([
          `DROP SCHEMA IF EXISTS public CASCADE`,
          `CREATE SCHEMA public`,
          `GRANT ALL ON SCHEMA public TO public`,
          `TRUNCATE system.schema_checksum`,
          `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'auth' AND table_name = 'user') THEN EXECUTE 'TRUNCATE TABLE auth."user" CASCADE'; END IF; END $$;`,
        ])
      }

      // One server with a known block and an unknown-language block, so each
      // code-highlighting step asserts against a single render.
      await resetPublicSchema()
      await startServerWithSchema({
        name: 'code-highlighting',
        pages: [
          {
            id: '1',
            name: 'snippets',
            path: '/snippets',
            components: [],
            markdown: {
              content:
                '# Snippets\n\n' +
                '```typescript\nexport const greet = (name: string): string => `Hi ${name}`\n```\n\n' +
                '```not-a-real-language\nfoo bar baz\n```\n',
              layout: 'prose',
            },
          },
        ],
      })
      await page.goto('/snippets')
      const article = page.locator('[data-component="markdown"], article')
      await expect(article).toBeVisible()

      await test.step('APP-PAGES-MARKDOWN-050: known language tokenized into spans', async () => {
        const code = article.locator('pre code').first()
        await expect(code).toContainText('export const greet')
        await expect(code.locator('span')).not.toHaveCount(0)
      })

      await test.step('APP-PAGES-MARKDOWN-051: unknown language degrades gracefully', async () => {
        await expect(article.locator('pre code', { hasText: 'foo bar baz' })).toBeVisible()
      })

      await test.step('APP-PAGES-MARKDOWN-052: token spans survive the sanitizer', async () => {
        await expect(article.locator('pre code span[class]').first()).toBeVisible()
      })

      await test.step('APP-PAGES-MARKDOWN-053: no inline style on highlighted code', async () => {
        await expect(article.locator('pre code [style], pre[style], pre code[style]')).toHaveCount(
          0
        )
      })

      await test.step('APP-PAGES-MARKDOWN-054: the default pair highlights the fence', async () => {
        const pre = article.locator('pre.shiki').first()
        await expect(pre).toHaveClass(/\bgithub-light\b/)
        await expect(pre).toHaveClass(/\bgithub-dark\b/)
      })

      await test.step('APP-PAGES-MARKDOWN-055: highlighted code renders (binary-embed readiness)', async () => {
        await expect(article.locator('pre code span[class]').first()).toBeVisible()
      })

      // ── Story: fences on the shadcn/ui Code Block anatomy ──
      {
        await test.step('APP-PAGES-MARKDOWN-056: a fence is drawn on the shadcn Code Block anatomy', async () => {
          await startServerWithSchema(
            {
              name: 'code-block-fences',
              pages: [
                {
                  id: '1',
                  name: 'guide',
                  path: '/guide',
                  components: [],
                  markdown: {
                    content:
                      '# Serve the app\n\n```typescript title=server.ts\nconst port = 3000\nBun.serve({ port, fetch })\n```\n\n' +
                      '```diff\n name: my-app\n-version: 1\n+version: 2\n```\n',
                    layout: 'prose',
                  },
                },
              ],
            },
            { freshDatabase: true }
          )
          await page.goto('/guide')
          const block = page.locator('[data-slot="code-block"]').first()
          await expect(block).toHaveAttribute('data-size', 'default')
          await expect(block).toHaveAttribute('data-variant', 'default')
          await expect(block.locator('[data-slot="code-block-title"]')).toHaveText('server.ts')
          await expect(
            block.locator('[data-slot="code-block-actions"] [data-slot="code-block-copy-button"]')
          ).toHaveCount(1)
          const contents = block.locator(
            '[data-slot="code-block-line"] [data-slot="code-block-line-content"]'
          )
          await expect(contents).toHaveText(['const port = 3000', 'Bun.serve({ port, fetch })'])
          await expect(contents.nth(0).locator('span[class*="tok-"]').first()).toBeVisible()
          await expect(block.locator('[style]')).toHaveCount(0)
        })

        await test.step('APP-PAGES-MARKDOWN-057: a diff fence draws added and removed lines with a drawn sign', async () => {
          const lines = page
            .locator('[data-slot="code-block"]')
            .nth(1)
            .locator('[data-slot="code-block-line"]')
          await expect(lines.nth(1)).toHaveAttribute('data-variant', 'removed')
          await expect(lines.nth(2)).toHaveAttribute('data-variant', 'added')
          await expect(lines.nth(2).locator('[data-slot="code-block-line-content"]')).toHaveText(
            'version: 2'
          )
          const marker = await lines
            .nth(2)
            .evaluate((el) => getComputedStyle(el, '::after').content)
          expect(marker).toBe('"+"')
        })
      }
    }
  )
})
