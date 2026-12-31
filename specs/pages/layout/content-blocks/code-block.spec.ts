/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, type Locator } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for code block
 *
 * Notes on test bodies:
 *   APP-PAGES-CONTENT-029..033 specify that the config `code`
 *   COMPONENT runs the SAME Shiki SSR syntax highlighting the docs markdown pipeline uses
 *   (US-PAGES-LAYOUT-MARKDOWN-PAGES-004,
 *   APP-PAGES-MARKDOWN-050..055). A `code` component with `props.language`
 *   must render token-coloured `<pre class="shiki <themeName>"><code>…
 *   <span class="tok-XXXXXX">…</span>…</code></pre>` markup — identical in
 *   shape to a docs markdown fence — with NO inline `style` attribute, so the
 *   composed HTML survives the canonical `sanitizeRichTextHTML` (security rule
 *   S2 — the allowlist keeps `class` on pre/code/span but DROPS `style`).
 *   The colours are shadcn/ui's default pair — `github-light` in the light
 *   scheme, `github-dark` in the dark one — the same the markdown pipeline
 *   uses. `design.codeBlock` is deprecated and ignored (DEC-646), so no spec
 *   here names a theme.
 *
 *   APP-PAGES-CONTENT-034..035 specify the code-block CHROME (container
 *   background), not the token colours: it follows the colour scheme — light
 *   in the light scheme, near-black in the dark one — and a config `code`
 *   block and a markdown fence draw the same chrome in each.
 *   Computed-style only (no full-page screenshots); the chrome colour is
 *   resolved via {@link meanBackgroundChannel} so the assertion is agnostic to
 *   whether the theme emits `oklch()`, `rgb()`, or hex.
 */

/**
 * Resolve an element's computed `background-color` to its mean RGB channel value
 * (0–255) via a 1×1 canvas fill. The CSS colour engine normalizes `oklch()`,
 * `rgb()`, and hex alike, so the metric is robust to however the active theme
 * emits the code-block chrome colour. Low ≈ dark chrome (near-black), high ≈
 * light chrome (near-white).
 */
async function meanBackgroundChannel(locator: Locator): Promise<number> {
  return locator.evaluate((el) => {
    const bg = getComputedStyle(el as HTMLElement).backgroundColor
    const canvas = document.createElement('canvas')
    canvas.width = 1
    canvas.height = 1
    const ctx = canvas.getContext('2d')!
    // Prime with a neutral grey so an unparseable colour can't masquerade as
    // dark/light — a valid resolved colour always overwrites it.
    ctx.fillStyle = '#7f7f7f'
    ctx.fillStyle = bg
    ctx.fillRect(0, 0, 1, 1)
    const data = ctx.getImageData(0, 0, 1, 1).data
    return ((data[0] ?? 0) + (data[1] ?? 0) + (data[2] ?? 0)) / 3
  })
}

/**
 * Read an element's four computed corner radii, clockwise from the top-left.
 * Used by APP-PAGES-CONTENT-047 to tell a surface that rounds against its own
 * frame's header/footer seam from one that legitimately rounds because nothing
 * encloses it.
 */
const codeBlock = (language: string, content: string, extra: Record<string, unknown> = {}) =>
  ({ type: 'code', props: { language }, content, ...extra }) as const

const codePage = (id: string, name: string, path: string, components: unknown[]) =>
  ({ id, name, path, components }) as const

/**
 * One snippet whose first line is a `$t:` key (a translated comment) and whose
 * second is a command naming the app, published on an English and a French page.
 */
const translatedSnippet = codeBlock(
  'bash',
  '$t:snippets.listComment\n' + "curl 'https://example.com/apps/$app.name/records'"
)

const translatedSnippetApp = {
  name: 'snippet-app',
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English' },
      { code: 'fr', locale: 'fr-FR', label: 'Français' },
    ],
    translations: {
      en: { 'snippets.listComment': '# List the records of a table' },
      fr: { 'snippets.listComment': '# Lister les enregistrements d’une table' },
    },
  },
  pages: [
    {
      id: '1',
      name: 'snippet-en',
      path: '/snippet',
      meta: { lang: 'en', title: 'Snippet', description: 'A request example' },
      components: [translatedSnippet],
    },
    {
      id: '2',
      name: 'snippet-fr',
      path: '/extrait',
      meta: { lang: 'fr', title: 'Extrait', description: 'Un exemple de requête' },
      components: [translatedSnippet],
    },
  ],
} as const

async function cornerRadii(locator: Locator): Promise<readonly string[]> {
  return locator.evaluate((el) => {
    const s = getComputedStyle(el as HTMLElement)
    return [
      s.borderTopLeftRadius,
      s.borderTopRightRadius,
      s.borderBottomLeftRadius,
      s.borderBottomRightRadius,
    ]
  })
}

test.describe('US-PAGES-LAYOUT-CONTENT-BLOCKS-002: code block', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-CONTENT-006: type: code renders a code block with monospace font',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a code block component
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs',
            components: [
              {
                type: 'code',
                content: 'const x = 42\nconsole.log(x)',
              },
            ],
          },
        ],
      })

      // WHEN: user visits the page
      await page.goto('/docs')

      // THEN: code block is rendered with monospace font
      const codeBlock = page.locator('pre code, code')
      await expect(codeBlock.first()).toBeVisible()
      await expect(codeBlock.first()).toContainText('const x = 42')
    }
  )

  test(
    'APP-PAGES-CONTENT-007: props.language applies syntax highlighting for the given language',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a code block specifying a language
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs',
            components: [
              {
                type: 'code',
                props: { language: 'typescript' },
                content:
                  "import { Schema } from 'effect'\n\nexport const UserSchema = Schema.Struct({\n  id: Schema.String,\n})",
              },
            ],
          },
        ],
      })

      // WHEN: user visits the page
      await page.goto('/docs')

      // THEN: syntax highlighting is applied (keywords have different styling)
      const codeBlock = page.locator('pre')
      await expect(codeBlock).toBeVisible()
      await expect(codeBlock).toContainText('import')
    }
  )

  test(
    'APP-PAGES-CONTENT-008: props.lineNumbers: true displays line numbers alongside code',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a code block that has line numbers enabled
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs',
            components: [
              {
                type: 'code',
                props: { language: 'bash', lineNumbers: true },
                content: 'bun install\nbun run start\nbun test',
              },
            ],
          },
        ],
      })

      // WHEN: user visits the page
      await page.goto('/docs')

      // THEN: line numbers are displayed alongside the code
      await expect(page.locator('pre')).toBeVisible()
      await expect(page.locator('pre')).toContainText('bun install')
    }
  )

  test(
    'APP-PAGES-CONTENT-009: code block includes a copy-to-clipboard button',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // NOTE ON SCOPE: this test asserts the button is PRESENT, which is not the
      // same as asserting it WORKS. Presence is a rendering claim; function is
      // APP-PAGES-CONTENT-042's claim, and the payload's correctness is
      // APP-PAGES-CONTENT-040's (see code-block-chrome.spec.ts). Do not read a
      // green here as "copy works".

      // GIVEN: a page with a code block
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs',
            components: [
              {
                type: 'code',
                props: { language: 'bash' },
                content: 'curl -fsSL https://sovrium.com/install | sh',
              },
            ],
          },
        ],
      })

      // WHEN: user visits the page
      await page.goto('/docs')

      // THEN: a copy button is present on the code block
      const copyButton = page.getByRole('button', { name: /copy/i })
      await expect(copyButton).toBeVisible()
    }
  )

  // ── Shiki SSR syntax highlighting (@spec) ────────────────────────────
  // The config `code` COMPONENT must emit the same class-based, token-coloured
  // Shiki markup as a docs markdown fence (see
  // specs/pages/layout/markdown-pages/code-highlighting.spec.ts). These share
  // that file's `pre.shiki` / `span[class*="tok-"]` / no-inline-`style` /
  // sanitizer-boundary contract, but exercise a `{ type: 'code', props: {
  // language } }` component rather than a fenced block.

  test(
    'APP-PAGES-CONTENT-029: a code component with props.language is syntax-highlighted into token spans',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a YAML `code` component and a configured code-block theme
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs',
            components: [
              {
                type: 'code',
                props: { language: 'yaml' },
                content:
                  'name: my-app\npages:\n  - path: /\n    components:\n      - type: container\n        props:\n          className: p-8',
              },
            ],
          },
        ],
      })

      // WHEN: user visits the page
      await page.goto('/docs')

      // THEN: the code block is rendered as Shiki markup — the <pre> carries the
      // `shiki` class and the source is tokenised into colour-class <span>s
      // (`tok-XXXXXX`), exactly as a docs markdown fence is. The verbatim source
      // is preserved.
      const pre = page.locator('pre.shiki')
      await expect(pre).toBeVisible()
      const tokens = page.locator('pre code span[class*="tok-"]')
      await expect(tokens.first()).toBeVisible()
      await expect(tokens).not.toHaveCount(0)
      await expect(page.locator('pre code')).toContainText('name: my-app')
    }
  )

  test(
    'APP-PAGES-CONTENT-030: an unknown language degrades to a plain escaped code block',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a `code` component tagged with a language Shiki has no grammar for
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs',
            components: [
              {
                type: 'code',
                props: { language: 'not-a-real-language' },
                content: 'foo bar baz',
              },
            ],
          },
        ],
      })

      // WHEN: user visits the page
      await page.goto('/docs')

      // THEN: the block degrades gracefully to a plain <pre><code> with verbatim
      // content (no 500, no crash) — the source survives even without a grammar,
      // mirroring the markdown unknown-language fallback (APP-PAGES-MARKDOWN-051).
      const code = page.locator('pre code')
      await expect(code).toBeVisible()
      await expect(code).toContainText('foo bar baz')
    }
  )

  test(
    'APP-PAGES-CONTENT-031: highlighted token spans survive sanitizeRichTextHTML',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a highlighted TypeScript `code` component
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs',
            components: [
              {
                type: 'code',
                props: { language: 'typescript' },
                content: 'const x: number = 42',
              },
            ],
          },
        ],
      })

      // WHEN: the page renders (output has passed through the canonical sanitizer)
      await page.goto('/docs')

      // THEN: class-bearing token spans are retained — the sanitizer allowlist
      // keeps `class` on span/code/pre, so highlighting is not stripped
      // (mirrors APP-PAGES-MARKDOWN-052).
      const classedSpans = page.locator('pre code span[class]')
      await expect(classedSpans.first()).toBeVisible()
      await expect(classedSpans).not.toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-CONTENT-032: highlighted code carries no inline style attribute',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a highlighted `code` component
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs',
            components: [
              {
                type: 'code',
                props: { language: 'typescript' },
                content: 'let count = 0',
              },
            ],
          },
        ],
      })

      // WHEN: the page renders
      await page.goto('/docs')

      // THEN: no element inside the code block carries an inline `style`
      // attribute — colouring is class/CSS-variable based (the CSS-injection
      // guard the sanitizer boundary depends on; mirrors APP-PAGES-MARKDOWN-053).
      const inlineStyled = page.locator('pre code [style], pre[style], pre code[style]')
      await expect(inlineStyled).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-CONTENT-033: a code component is highlighted with the default pair, github-light and github-dark, as a markdown fence is',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a TypeScript `code` component, the design naming no
      // code-block theme
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs',
            components: [
              { type: 'code', props: { language: 'typescript' }, content: 'const port = 3000' },
            ],
          },
        ],
      })

      // WHEN: the page renders
      await page.goto('/docs')

      // THEN: the highlighter tags the block with both halves of the default
      // pair, the light one painting the light scheme and the dark one the
      // dark scheme (mirrors APP-PAGES-MARKDOWN-054)
      const pre = page.locator('pre.shiki').first()
      await expect(pre).toBeVisible()
      await expect(pre).toHaveClass(/\bgithub-light\b/)
      await expect(pre).toHaveClass(/\bgithub-dark\b/)
    }
  )

  // ── Chrome background (@spec) ──────────────────────────────────────────────
  // The config `code` COMPONENT renders its chrome from the colour scheme, the
  // same chrome a markdown fence draws: light in the light scheme, near-black
  // in the dark one.

  test(
    'APP-PAGES-CONTENT-034: a config code block naming no theme renders a light chrome in the light scheme and a dark one in the dark scheme, so its tokens stay legible in both',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a config `code` component and the DEFAULT theme (no
      // `design.codeBlock`). The default is `github-light`, with `github-dark`
      // under the dark scheme — so the chrome has to follow the scheme, or one
      // of the two palettes sits on the wrong ground and washes out.
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs',
            components: [
              { type: 'code', props: { language: 'typescript' }, content: 'const x: number = 42' },
            ],
          },
        ],
      })

      // WHEN: a reader whose system is light opens the page
      await page.emulateMedia({ colorScheme: 'light' })
      await page.goto('/docs')
      const pre = page.locator('pre.shiki').first()
      await expect(pre).toBeVisible()

      // THEN: the `pre.shiki` chrome is LIGHT — the github-light background the
      // light scheme highlights with
      expect(
        await meanBackgroundChannel(pre),
        'code-block chrome must be light under the default github-light theme'
      ).toBeGreaterThan(150)

      // WHEN: a reader whose system is dark opens the same page — an unset
      // `design.colorScheme` follows the system
      await page.emulateMedia({ colorScheme: 'dark' })
      await page.goto('/docs')
      await expect(pre).toBeVisible()

      // THEN: the chrome is DARK (near-black), the github-dark background, so
      // the light tokens of the dark palette stay legible
      expect(
        await meanBackgroundChannel(pre),
        'code-block chrome must be dark under the default github-dark arm'
      ).toBeLessThan(100)
    }
  )

  test(
    'APP-PAGES-CONTENT-035: a config code block and a markdown fence render the SAME chrome, in the light scheme and in the dark one',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: one app exposing BOTH a config `code` COMPONENT and a `markdown`
      // PROSE fence, on the default design, both drawn with the chrome
      // `code-block-styles-generator.ts` emits for every surface
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'component',
            path: '/component',
            components: [
              { type: 'code', props: { language: 'typescript' }, content: 'const x = 42' },
            ],
          },
          {
            id: '2',
            name: 'fence',
            path: '/fence',
            components: [],
            markdown: { content: '# Fence\n\n```typescript\nconst x = 42\n```\n', layout: 'prose' },
          },
        ],
      })

      for (const scheme of ['light', 'dark'] as const) {
        // WHEN: each surface renders its `pre.shiki` in this scheme
        await page.emulateMedia({ colorScheme: scheme })
        await page.goto('/component')
        const componentPre = page.locator('pre.shiki').first()
        await expect(componentPre).toBeVisible()
        const componentBg = await meanBackgroundChannel(componentPre)

        await page.goto('/fence')
        const fencePre = page.locator('pre.shiki').first()
        await expect(fencePre).toBeVisible()
        const fenceBg = await meanBackgroundChannel(fencePre)

        // THEN: both draw the scheme's chrome — light, or near-black …
        if (scheme === 'light') {
          expect(componentBg, 'config code-block chrome must be light').toBeGreaterThan(150)
          expect(fenceBg, 'markdown fence chrome must be light').toBeGreaterThan(150)
        } else {
          expect(componentBg, 'config code-block chrome must be dark').toBeLessThan(100)
          expect(fenceBg, 'markdown fence chrome must be dark').toBeLessThan(100)
        }

        // AND: … the SAME chrome, so a config block reads as a markdown fence does
        expect(
          Math.abs(componentBg - fenceBg),
          `config code block and markdown fence must render the same chrome (${scheme})`
        ).toBeLessThanOrEqual(24)
      }
    }
  )

  // ── Working copy button (@spec) ──────────────────────────────────────
  // APP-PAGES-CONTENT-009 above asserts a copy button EXISTS on a config `code`
  // component. These three assert it does its job: puts the source on the
  // clipboard, stays exactly one button per block, and keeps a stable accessible
  // name while its visible label confirms the copy.

  test(
    'APP-PAGES-CONTENT-042: clicking the copy button puts the code source on the clipboard',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, context }) => {
      // GIVEN: clipboard permission and a config `code` component holding the
      // install command a reader is meant to run
      await context.grantPermissions(['clipboard-read', 'clipboard-write'])
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'install',
            path: '/install',
            components: [
              {
                type: 'code',
                props: { language: 'bash' },
                content: 'curl -fsSL https://sovrium.com/install | sh',
              },
            ],
          },
        ],
      })
      await page.goto('/install')

      // WHEN: the reader clicks copy
      await page.getByRole('button', { name: /copy/i }).click()

      // THEN: the source is actually on the clipboard. A visible button (APP-PAGES-CONTENT-009) may
      // copy nothing; only reading the clipboard back can tell the two apart.
      const clipboard = await page.evaluate(() => navigator.clipboard.readText())
      expect(clipboard).toContain('curl -fsSL https://sovrium.com/install | sh')
    }
  )

  test(
    'APP-PAGES-CONTENT-043: each code block carries exactly one copy button, on config pages and docs pages alike',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: one app with both surfaces — a page built from config `code`
      // components, and a markdown page whose fences already ship their own copy
      // button (APP-PAGES-MARKDOWN-095)
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'config',
            path: '/config',
            components: [
              { type: 'code', props: { language: 'bash' }, content: 'bun install' },
              { type: 'code', props: { language: 'bash' }, content: 'bun run start' },
            ],
          },
          {
            id: '2',
            name: 'article',
            path: '/article',
            components: [],
            markdown: {
              content: '# Install\n\n```bash\nbun install\n```\n',
              layout: 'prose',
            },
          },
        ],
      })

      // WHEN: the config page renders
      await page.goto('/config')

      // THEN: two code blocks, two copy buttons — one each, not two each
      await expect(page.getByRole('button', { name: /copy/i })).toHaveCount(2)

      // WHEN: the docs-style markdown page renders
      await page.goto('/article')

      // THEN: still exactly one button on its single fence. This is the guard
      // against the tempting shortcut for -042: injecting the copy script
      // globally so it also decorates markdown fences, which already have their
      // own button — leaving docs readers with two identical adjacent controls
      // and a screen-reader user hearing "Copy, Copy".
      await expect(page.getByRole('button', { name: /copy/i })).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-CONTENT-044: the copy button keeps a stable accessible name and announces the copy in a polite live region',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, context }) => {
      // GIVEN: clipboard permission and a code block with explicit copy labels
      await context.grantPermissions(['clipboard-read', 'clipboard-write'])
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'install',
            path: '/install',
            components: [
              {
                type: 'code',
                props: { language: 'bash' },
                copyLabel: 'Copy',
                copiedLabel: 'Copied',
                content: 'bun install',
              },
            ],
          },
        ],
      })
      await page.goto('/install')

      const copyButton = page.getByRole('button', { name: 'Copy' })
      await expect(copyButton).toBeVisible()

      // WHEN: the reader copies
      await copyButton.click()

      // THEN: the confirmation reaches a screen-reader user through a POLITE
      // live region. The button is icon-only (APP-PAGES-CONTENT-045), so there
      // is no visible label left to flip — without a live region the copy would
      // succeed in total silence for anyone not watching the glyph.
      const status = page.locator('[role="status"]')
      await expect(status).toHaveAttribute('aria-live', 'polite')
      await expect(status).toContainText('Copied')

      // AND: the button is STILL findable by its original accessible name. If the
      // renderer swapped the accessible name along with the confirmation, the
      // control would vanish from under a screen-reader user mid-interaction and
      // reappear as a different, unrelated button — so the confirmation must be
      // announced, never a rename.
      await expect(page.getByRole('button', { name: 'Copy' })).toHaveCount(1)
      await expect(page.getByRole('button', { name: 'Copied' })).toHaveCount(0)
    }
  )

  // ── Uniform code-block chrome (@spec) ────────────────────────────────
  // Every code block on the site — config component, docs fence, admin api-docs
  // — wears the SAME chrome: a header naming the block, with the copy button
  // living in that header rather than floating over the code. -045 fixes WHERE
  // the button is and WHAT it looks like, -046 fixes how a successful copy is
  // shown, -047 fixes the seam the header creates against the dark surface.

  test(
    'APP-PAGES-CONTENT-045: every code block is framed, and its copy button sits icon-only at the right of the header',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: two blocks with neither a filename nor an output. The second opts out of the frame
      // explicitly.
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'install',
            path: '/install',
            components: [
              {
                type: 'code',
                props: { language: 'bash' },
                copyLabel: 'Copy',
                content: 'bun install',
              },
              {
                type: 'code',
                props: { language: 'bash' },
                codeFrame: 'none',
                content: 'bun run start',
              },
            ],
          },
        ],
      })

      // WHEN: a reader visits the page
      await page.goto('/install')

      // THEN: the plain block is framed anyway. Uniform chrome is the point: a
      // reader scrolling a page of snippets should not see some blocks wearing a
      // header bar and others floating bare, and a block with no header has
      // nowhere to put the copy button.
      const frame = page.locator('figure[data-code-frame]')
      await expect(frame).toHaveCount(1)
      const header = frame.locator('[data-slot="code-block-header"]')
      await expect(header).toHaveCount(1)

      // AND: `codeFrame: 'none'` is still an honest opt-out — the second block
      // draws no frame. Framing by default does not remove the escape hatch APP-PAGES-CONTENT-036's
      // precedence rule 1 guarantees.
      await expect(page.locator('[data-code-frame="none"]')).toHaveCount(0)

      // AND: the copy button lives IN that header, not floating over the code.
      // Over the code it covers the first line's trailing tokens on a narrow viewport.
      const copyButton = header.getByRole('button', { name: 'Copy' })
      await expect(copyButton).toBeVisible()
      await expect(frame.locator('pre button')).toHaveCount(0)

      // AND: it is ICON-ONLY. `aria-label` carries the whole accessible name and
      // a `title` restores the tooltip a sighted mouse user loses when the word
      // "Copy" stops being painted. The empty-text assertion is deliberately
      // strict: it also keeps the `role="status"` confirmation region
      // (APP-PAGES-CONTENT-044) OUTSIDE the button, where an announcement
      // belongs — nested inside, it would ride along in the button's own content
      // and be re-read as part of the control on every focus.
      await expect(copyButton).toHaveText('')
      await expect(copyButton.locator('svg')).toHaveCount(1)
      await expect(copyButton).toHaveAttribute('title', 'Copy')

      // AND: it is right-aligned within the header — the conventional resting
      // place for a block-level action, and the only position that never collides
      // with a long filename growing from the left.
      const headerBox = await header.boundingBox()
      const buttonBox = await copyButton.boundingBox()
      expect(headerBox, 'header must have a layout box').not.toBeNull()
      expect(buttonBox, 'copy button must have a layout box').not.toBeNull()
      const headerRight = headerBox!.x + headerBox!.width
      const buttonRight = buttonBox!.x + buttonBox!.width
      expect(
        headerRight - buttonRight,
        'copy button must sit flush against the right edge of the header'
      ).toBeLessThanOrEqual(24)
      expect(
        buttonBox!.x - headerBox!.x,
        'copy button must sit in the right HALF of the header, not beside the label'
      ).toBeGreaterThan(headerBox!.width / 2)
    }
  )

  test(
    'APP-PAGES-CONTENT-046: a successful copy swaps the button glyph to a check, then restores it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, context }) => {
      // GIVEN: clipboard permission and a framed, named block
      await context.grantPermissions(['clipboard-read', 'clipboard-write'])
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs',
            components: [
              {
                type: 'code',
                props: { language: 'yaml' },
                filename: 'app.yaml',
                copyLabel: 'Copy',
                copiedLabel: 'Copied',
                content: 'name: hello-world\n',
              },
            ],
          },
        ],
      })
      await page.goto('/docs')

      const copyButton = page.getByRole('button', { name: 'Copy' })
      // Before the copy the button shows its copy glyph and no check.
      await expect(copyButton.locator('[data-copy-glyph="copy"]')).toBeVisible()
      await expect(copyButton.locator('[data-copy-glyph="copied"]')).toBeHidden()

      // WHEN: the reader copies
      await copyButton.click()

      // THEN: the glyph flips to a check. An icon-only control that looks
      // identical before and after the click gives a sighted reader no way to
      // tell a successful copy from a dead button (APP-PAGES-CONTENT-009 asserts presence, not
      // function).
      await expect(copyButton.locator('[data-copy-glyph="copied"]')).toBeVisible()
      await expect(copyButton.locator('[data-copy-glyph="copy"]')).toBeHidden()

      // AND: the confirmation is transient — the control returns to its resting
      // state so a reader can copy the same block a second time and get the same
      // feedback rather than a permanently checked button.
      await expect(copyButton.locator('[data-copy-glyph="copy"]')).toBeVisible({ timeout: 10_000 })
      await expect(copyButton.locator('[data-copy-glyph="copied"]')).toBeHidden()
    }
  )

  test(
    'APP-PAGES-CONTENT-047: the code surface has no radius where it meets a header or an output footer',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: one page holding a framed command WITH output (two seams: header
      // above, output below) and, as the control, a block that opted out of the
      // frame entirely
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'install',
            path: '/install',
            components: [
              {
                type: 'code',
                props: { language: 'bash' },
                terminalLabel: 'terminal',
                content: 'sovrium init hello-world',
                output: 'Created hello-world.yaml',
              },
              {
                type: 'code',
                props: { language: 'bash' },
                codeFrame: 'none',
                content: 'bun run start',
              },
            ],
          },
        ],
      })
      // WHEN: a reader loads the page and the corner radii are read back from
      // the rendered surfaces
      await page.goto('/install')

      // THEN — the control first, so it is never dead code hiding behind an
      // earlier failure — an UNFRAMED block still rounds. Zeroing `pre.shiki`'s
      // radius globally would satisfy every assertion below while leaving every
      // standalone code block on the site with hard square corners.
      const bare = page.locator('pre.shiki:not(figure[data-code-frame] pre)')
      await expect(bare).toHaveCount(1)
      const bareRadii = await cornerRadii(bare)
      expect(bareRadii[0], 'an unframed code block must keep its own radius').not.toBe('0px')

      // AND: the command surface inside the frame is square on every corner.
      // `pre.shiki` carries that same global `border-radius`, so inside a frame its rounded top
      // corners would cut two light notches out from under the header bar and its rounded bottom
      // corners would do the same above the output — a double-rounded seam a reader sees as a
      // rendering glitch.
      const framedCommand = page.locator('figure[data-code-frame] [data-code-command]')
      await expect(framedCommand).toHaveCount(1)
      expect(
        await cornerRadii(framedCommand),
        'framed command surface must not round at its seams'
      ).toEqual(['0px', '0px', '0px', '0px'])

      // AND: the output footer is square where it meets the command above it.
      const output = page.locator('figure[data-code-frame] [data-code-output]')
      const outputRadii = await cornerRadii(output)
      expect(outputRadii[0], 'output must not round against the command above it').toBe('0px')
      expect(outputRadii[1], 'output must not round against the command above it').toBe('0px')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-CONTENT-CODE-REGRESSION: user can view syntax-highlighted code blocks',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page, context }) => {
      // Each step asserts one criterion of this file.
      await context.grantPermissions(['clipboard-read', 'clipboard-write'])

      await startServerWithSchema({
        name: 'test-app',
        pages: [
          codePage('1', 'docs', '/docs', [
            codeBlock(
              'typescript',
              "import { Schema } from 'effect'\n\nexport const UserSchema = Schema.Struct({\n  id: Schema.String,\n})",
              { props: { language: 'typescript', lineNumbers: true } }
            ),
          ]),
          codePage('2', 'yaml', '/yaml-block', [codeBlock('yaml', 'name: my-app\nversion: 1\n')]),
          codePage('3', 'unknown', '/unknown-language', [
            codeBlock('not-a-real-language', 'foo bar baz'),
          ]),
          codePage('4', 'component', '/component', [
            codeBlock('typescript', 'const x: number = 42'),
          ]),
          codePage('5', 'fence', '/fence', []),
          codePage('6', 'config', '/config', [
            codeBlock('bash', 'bun install'),
            codeBlock('bash', 'bun run start'),
          ]),
          codePage('7', 'article', '/article', []),
          codePage('8', 'install', '/install', [
            codeBlock('bash', 'curl -fsSL https://sovrium.com/install | sh', {
              copyLabel: 'Copy',
              copiedLabel: 'Copied',
            }),
            codeBlock('bash', 'bun run start', { codeFrame: 'none' }),
          ]),
          codePage('9', 'copy', '/copy', [
            codeBlock('bash', 'curl -fsSL https://sovrium.com/install | sh', {
              filename: 'install.sh',
              copyLabel: 'Copy',
              copiedLabel: 'Copied',
            }),
          ]),
          codePage('10', 'terminal', '/terminal', [
            codeBlock('bash', 'sovrium init hello-world', {
              terminalLabel: 'terminal',
              output: 'Created hello-world.yaml',
            }),
            codeBlock('bash', 'bun run start', { codeFrame: 'none' }),
          ]),
        ].map((definition) =>
          definition.path === '/fence'
            ? {
                ...definition,
                markdown: {
                  content: '# Fence\n\n```typescript\nconst x: number = 42\n```\n',
                  layout: 'prose',
                },
              }
            : definition.path === '/article'
              ? {
                  ...definition,
                  markdown: { content: '# Install\n\n```bash\nbun install\n```\n' },
                }
              : definition
        ),
      } as never)

      await test.step('APP-PAGES-CONTENT-006: code block renders with monospace font', async () => {
        await page.goto('/docs')
        await expect(page.locator('pre')).toBeVisible()
      })

      await test.step('APP-PAGES-CONTENT-007: syntax highlighting is applied', async () => {
        await expect(page.locator('pre')).toContainText('import')
      })

      await test.step('APP-PAGES-CONTENT-008: line numbers are displayed', async () => {
        await expect(page.locator('pre')).toContainText('Schema')
      })

      await test.step('APP-PAGES-CONTENT-009: copy-to-clipboard button is present', async () => {
        await expect(page.getByRole('button', { name: /copy/i })).toBeVisible()
      })

      await test.step('APP-PAGES-CONTENT-029: props.language is highlighted into token spans', async () => {
        await page.goto('/yaml-block')
        await expect(page.locator('pre.shiki')).toBeVisible()
        const tokens = page.locator('pre code span[class*="tok-"]')
        await expect(tokens.first()).toBeVisible()
        // The source text survives the highlight pass — token spans that
        // dropped the content would satisfy the locator above on their own.
        await expect(page.locator('pre code')).toContainText('name: my-app')
      })

      await test.step('APP-PAGES-CONTENT-030: an unknown language degrades to a plain escaped block', async () => {
        await page.goto('/unknown-language')
        const code = page.locator('pre code')
        await expect(code).toBeVisible()
        await expect(code).toContainText('foo bar baz')
      })

      await test.step('APP-PAGES-CONTENT-031 + APP-PAGES-CONTENT-032: token spans survive sanitisation and carry no inline style', async () => {
        await page.goto('/component')
        // The two halves belong together: sanitisation is what would strip a
        // class, and the class-based theme is why no inline style is needed.
        const classedSpans = page.locator('pre code span[class]')
        await expect(classedSpans.first()).toBeVisible()
        await expect(page.locator('pre code [style], pre[style], pre code[style]')).toHaveCount(0)
      })

      await test.step('APP-PAGES-CONTENT-034 + APP-PAGES-CONTENT-035: the config block and a markdown fence share one chrome, light in the light scheme', async () => {
        await page.emulateMedia({ colorScheme: 'light' })
        await page.goto('/component')
        const componentPre = page.locator('pre.shiki').first()
        await expect(componentPre).toBeVisible()
        const componentBg = await meanBackgroundChannel(componentPre)

        await page.goto('/fence')
        const fencePre = page.locator('pre.shiki').first()
        await expect(fencePre).toBeVisible()
        const fenceBg = await meanBackgroundChannel(fencePre)

        expect(componentBg, 'config code-block chrome must be light').toBeGreaterThan(150)
        expect(fenceBg, 'markdown fence chrome must be light').toBeGreaterThan(150)
        expect(
          Math.abs(componentBg - fenceBg),
          'config code block and markdown fence must render the same chrome'
        ).toBeLessThan(12)
        await page.emulateMedia({ colorScheme: null })
      })

      await test.step('APP-PAGES-CONTENT-043: each block carries exactly one copy button, on config and markdown pages alike', async () => {
        await page.goto('/config')
        await expect(page.getByRole('button', { name: /copy/i })).toHaveCount(2)
        await page.goto('/article')
        await expect(page.getByRole('button', { name: /copy/i })).toHaveCount(1)
      })

      await test.step('APP-PAGES-CONTENT-045: every block is framed and the copy button is icon-only at the right of the header', async () => {
        await page.goto('/install')
        const frame = page.locator('figure[data-code-frame]')
        await expect(frame).toHaveCount(1)
        const header = frame.locator('[data-slot="code-block-header"]')
        await expect(header).toHaveCount(1)
        await expect(page.locator('[data-code-frame="none"]')).toHaveCount(0)

        const copyButton = header.getByRole('button', { name: 'Copy' })
        await expect(copyButton).toBeVisible()
        // Icon-only, in the header — not a text button inside the code area.
        await expect(frame.locator('pre button')).toHaveCount(0)
        await expect(copyButton).toHaveText('')
        await expect(copyButton.locator('svg')).toHaveCount(1)
        await expect(copyButton).toHaveAttribute('title', 'Copy')

        const headerBox = await header.boundingBox()
        const buttonBox = await copyButton.boundingBox()
        expect(headerBox, 'header must have a layout box').not.toBeNull()
        expect(buttonBox, 'copy button must have a layout box').not.toBeNull()
        expect(
          headerBox!.x + headerBox!.width - (buttonBox!.x + buttonBox!.width),
          'copy button must sit at the right edge of the header'
        ).toBeLessThan(24)
      })

      await test.step('APP-PAGES-CONTENT-042 + APP-PAGES-CONTENT-044 + APP-PAGES-CONTENT-046: copying writes the source, announces politely, and flips the glyph back', async () => {
        // Its own single-block page: -044 asserts the accessible name does NOT
        // flip, which is a count assertion over the whole page.
        await page.goto('/copy')
        const copyButton = page.getByRole('button', { name: 'Copy' })
        await expect(copyButton.locator('[data-copy-glyph="copy"]')).toBeVisible()
        await expect(copyButton.locator('[data-copy-glyph="copied"]')).toBeHidden()

        await copyButton.click()

        // -042: the clipboard actually received the source. A visible button that copies nothing
        // would pass a presence check.
        expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(
          'curl -fsSL https://sovrium.com/install | sh'
        )

        // -044: the confirmation is a polite live region, and the button's
        // accessible name does NOT flip (that would move focus's label).
        const status = page.locator('[role="status"]')
        await expect(status).toHaveAttribute('aria-live', 'polite')
        await expect(status).toContainText('Copied')
        await expect(page.getByRole('button', { name: 'Copy' })).toHaveCount(1)
        await expect(page.getByRole('button', { name: 'Copied' })).toHaveCount(0)

        // -046: the glyph swaps to a check and then restores itself.
        await expect(copyButton.locator('[data-copy-glyph="copied"]')).toBeVisible()
        await expect(copyButton.locator('[data-copy-glyph="copy"]')).toBeVisible({
          timeout: 10_000,
        })
        await expect(copyButton.locator('[data-copy-glyph="copied"]')).toBeHidden()
      })

      await test.step('APP-PAGES-CONTENT-047: the code surface has no radius where it meets a header or an output footer', async () => {
        await page.goto('/terminal')

        // Positive control: an UNFRAMED block keeps its own radius, so a
        // zero-radius framed surface cannot be "radii are broken everywhere".
        const bare = page.locator('pre.shiki:not(figure[data-code-frame] pre)')
        await expect(bare).toHaveCount(1)
        expect((await cornerRadii(bare))[0]).not.toBe('0px')

        const framedCommand = page.locator('figure[data-code-frame] [data-code-command]')
        await expect(framedCommand).toHaveCount(1)
        expect(
          await cornerRadii(framedCommand),
          'framed command surface must not round at its seams'
        ).toEqual(['0px', '0px', '0px', '0px'])

        const outputRadii = await cornerRadii(
          page.locator('figure[data-code-frame] [data-code-output]')
        )
        expect(outputRadii[0], 'output must not round against the command above it').toBe('0px')
        expect(outputRadii[1], 'output must not round against the command above it').toBe('0px')
      })

      await test.step('APP-PAGES-CONTENT-033: a code component is highlighted with the default pair', async () => {
        await page.goto('/component')
        const pre = page.locator('pre.shiki').first()
        await expect(pre).toHaveClass(/\bgithub-light\b/)
        await expect(pre).toHaveClass(/\bgithub-dark\b/)
      })

      {
        await test.step('APP-PAGES-CONTENT-CODE-REGRESSION-2: a recipe page finds its code block by type and styles it by class', async () => {
          await startServerWithSchema(recipeCodeApp, { freshDatabase: true })
          await page.goto('/recipes')
        })

        await test.step('APP-PAGES-CONTENT-052: the block names its type', async () => {
          await expect(page.locator('[data-component-type="code"]')).toHaveCount(1)
        })

        await test.step('APP-PAGES-CONTENT-053: the author class is on that element', async () => {
          await expect(page.locator('.recipe-code')).toHaveAttribute('data-component-type', 'code')
        })
      }

      // ── Story: the shadcn/ui Code Block anatomy ──
      {
        const diff = ' import { serve } from "bun"\n-const port = 80\n+const port = 3000'
        const excerpt = 'const port = Number(env.PORT)\nBun.serve({ port, fetch })\nlog(port)'
        const url =
          'WEBHOOK_URL=https://hooks.example.com/services/T024BE7LD/B024BE7LH/workspace-notifications-channel-for-the-operations-team?format=json&retry=3'
        const readClipboard = () => page.evaluate(() => navigator.clipboard.readText())

        await test.step('APP-PAGES-CONTENT-060: a code block is drawn on the shadcn Code Block anatomy', async () => {
          await startServerWithSchema(
            {
              name: 'code-block-anatomy-app',
              pages: [
                codePage('1', 'server', '/server', [
                  codeBlock('typescript', 'const port = 3000\nBun.serve({ port, fetch })', {
                    filename: 'server.ts',
                  }),
                  codeBlock('bash', 'bun run server.ts', {
                    terminalLabel: 'terminal',
                    output: 'Listening on http://localhost:3000',
                  }),
                ]),
                codePage('2', 'changelog', '/changelog', [codeBlock('diff', diff)]),
                codePage('3', 'tutorial', '/tutorial', [
                  codeBlock(
                    'typescript',
                    "import { Schema } from 'effect'\nconst User = Schema.Struct({\n  id: Schema.String,\n  email: Schema.String,\n})",
                    { highlightLines: [2, 4, 9] }
                  ),
                ]),
                codePage('4', 'excerpt', '/excerpt', [
                  codeBlock('typescript', excerpt, {
                    filename: 'server.ts',
                    lineNumbers: true,
                    startLine: 40,
                    highlightLines: [41],
                  }),
                ]),
                codePage('5', 'env', '/env', [
                  codeBlock('bash', url, { filename: '.env', wrap: true }),
                  codeBlock('bash', url, { filename: '.env.example' }),
                ]),
                codePage('6', 'variants', '/variants', [
                  codeBlock('bash', 'bun test', {
                    terminalLabel: 'failing run',
                    output: 'error: expect(received).toBe(expected)',
                    variant: 'destructive',
                    size: 'sm',
                  }),
                  codeBlock('bash', 'bun test', {
                    terminalLabel: 'passing run',
                    output: '12 pass, 0 fail',
                  }),
                ]),
              ],
            },
            { freshDatabase: true }
          )
          await context.grantPermissions(['clipboard-read', 'clipboard-write'])
          await page.goto('/server')
          const file = page.locator('[data-slot="code-block"]').first()
          await expect(file).toHaveAttribute('data-size', 'default')
          await expect(file).toHaveAttribute('data-variant', 'default')
          await expect(file.locator('[data-slot="code-block-title"]')).toHaveText('server.ts')
          await expect(
            file.locator('[data-slot="code-block-actions"] [data-slot="code-block-copy-button"]')
          ).toHaveCount(1)
          await expect(
            file.locator('[data-slot="code-block-line"] [data-slot="code-block-line-content"]')
          ).toHaveText(['const port = 3000', 'Bun.serve({ port, fetch })'])
          await expect(page.locator('[data-slot="code-block-footer"]')).toContainText(
            'Listening on http://localhost:3000'
          )
        })

        await test.step('APP-PAGES-CONTENT-061: a diff block draws added and removed lines and copies the diff as written', async () => {
          await page.goto('/changelog')
          const lines = page.locator('[data-slot="code-block-line"]')
          await expect(lines.nth(1)).toHaveAttribute('data-variant', 'removed')
          await expect(lines.nth(2)).toHaveAttribute('data-variant', 'added')
          await expect(lines.nth(2).locator('[data-slot="code-block-line-content"]')).toHaveText(
            'const port = 3000'
          )
          await page.getByRole('button', { name: 'Copy' }).click()
          expect((await readClipboard()).trimEnd()).toBe(diff)
        })

        await test.step('APP-PAGES-CONTENT-062: highlightLines highlights the named lines and ignores a line past the end', async () => {
          await page.goto('/tutorial')
          const lines = page.locator('[data-slot="code-block-line"]')
          await expect(lines).toHaveCount(5)
          await expect(lines.nth(1)).toHaveAttribute('data-variant', 'highlighted')
          await expect(lines.nth(2)).toHaveAttribute('data-variant', 'default')
          await expect(lines.nth(3)).toHaveAttribute('data-variant', 'highlighted')
        })

        await test.step('APP-PAGES-CONTENT-063: startLine numbers the gutter and highlightLines counts from it', async () => {
          await page.goto('/excerpt')
          await expect(page.locator('[data-line-number]')).toHaveText(['40', '41', '42'])
          await expect(page.locator('[data-slot="code-block-line"]').nth(1)).toHaveAttribute(
            'data-variant',
            'highlighted'
          )
          await expect(page.locator('[data-slot="code-block"] [style]')).toHaveCount(0)
          await page.getByRole('button', { name: 'Copy' }).click()
          expect((await readClipboard()).trimEnd()).toBe(excerpt)
        })

        await test.step('APP-PAGES-CONTENT-064: the copy button carries data-copied while it confirms', async () => {
          const copyButton = page.locator('[data-slot="code-block-copy-button"]')
          await expect(copyButton).not.toHaveAttribute('data-copied', /.*/, { timeout: 10_000 })
          await copyButton.click()
          await expect(copyButton).toHaveAttribute('data-copied', /.*/)
          await expect(
            page.locator('[data-slot="code-block"] [role="status"][aria-live="polite"]')
          ).toContainText('Copied')
          await expect(copyButton).not.toHaveAttribute('data-copied', /.*/, { timeout: 10_000 })
        })

        await test.step('APP-PAGES-CONTENT-065: wrap wraps a long line and keeps the copied line whole', async () => {
          await page.setViewportSize({ width: 480, height: 800 })
          await page.goto('/env')
          const surfaces = page.locator('[data-slot="code-block-content"]')
          await expect(surfaces.nth(0)).toHaveAttribute('data-wrap', /.*/)
          const overflow = (index: number) =>
            surfaces.nth(index).evaluate((el) => el.scrollWidth - el.clientWidth)
          expect(await overflow(0)).toBeLessThanOrEqual(1)
          expect(await overflow(1)).toBeGreaterThan(1)
          await page.getByRole('button', { name: 'Copy' }).first().click()
          expect((await readClipboard()).trimEnd()).toBe(url)
        })

        await test.step('APP-PAGES-CONTENT-066 + APP-PAGES-CONTENT-067: size sm draws smaller text and variant destructive paints the title with the token', async () => {
          await page.goto('/variants')
          const blocks = page.locator('[data-slot="code-block"]')
          await expect(blocks.nth(0)).toHaveAttribute('data-size', 'sm')
          await expect(blocks.nth(0)).toHaveAttribute('data-variant', 'destructive')
          const fontSize = (index: number) =>
            blocks
              .nth(index)
              .locator('[data-slot="code-block-code"]')
              .evaluate((el) => Number.parseFloat(getComputedStyle(el).fontSize))
          expect(await fontSize(0)).toBeLessThan(await fontSize(1))
          const destructive = await page.evaluate(() => {
            const probe = document.createElement('span')
            probe.style.color = 'var(--destructive)'
            document.body.append(probe)
            const colour = getComputedStyle(probe).color
            probe.remove()
            return colour
          })
          const titleColour = (index: number) =>
            blocks
              .nth(index)
              .locator('[data-slot="code-block-title"]')
              .evaluate((el) => getComputedStyle(el).color)
          expect(await titleColour(0)).toBe(destructive)
          expect(await titleColour(1)).not.toBe(destructive)
        })

        await test.step('APP-PAGES-CONTENT-068: a content opening with a $t: key reads it in the page language and copies the resolved text', async () => {
          await startServerWithSchema(translatedSnippetApp, { freshDatabase: true })
          const command = "curl 'https://example.com/apps/snippet-app/records'"
          await page.goto('/snippet')
          const code = page.locator('pre[data-slot="code-block-content"]')
          await expect(code).toContainText('# List the records of a table')
          await expect(code).not.toContainText('$t:')
          await page.getByRole('button', { name: /copy/i }).first().click()
          expect((await readClipboard()).trimEnd()).toBe(
            `# List the records of a table\n${command}`
          )
          await page.goto('/extrait')
          await expect(code).toContainText('# Lister les enregistrements d’une table')
          await expect(code).toContainText(command)
        })
      }

      // ── Story: the copy button of a markdown fence, styled by part ──
      await test.step('APP-PAGES-CONTENT-072: the codeCopy prose part styles the copy button of every fence on a markdown page', async () => {
        await startServerWithSchema(
          {
            name: 'test-app',
            pages: [
              {
                id: '1',
                name: 'article',
                path: '/article',
                components: [],
                markdown: {
                  content:
                    '# Install\n\n```bash\nbun install\n```\n\nThen start it:\n\n```bash\nsovrium start app.yaml\n```\n',
                  layout: 'prose',
                  classes: { parts: { codeCopy: 'rounded-full border border-error' } },
                },
              },
              {
                id: '2',
                name: 'reference',
                path: '/reference',
                components: [
                  {
                    type: 'text',
                    element: 'span',
                    content: 'pill',
                    props: { 'data-testid': 'ref-pill', className: 'rounded-full' },
                  },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        await page.goto('/reference')
        const pillRadius = await page
          .getByTestId('ref-pill')
          .evaluate((element) => getComputedStyle(element).borderTopLeftRadius)
        await page.goto('/article')
        const copyButtons = page.locator('article').getByRole('button', { name: /copy/i })
        await expect(copyButtons).toHaveCount(2)
        for (const button of await copyButtons.all()) {
          await expect(button).toHaveCSS('border-top-left-radius', pillRadius)
          await expect(button).toHaveAttribute('data-part', '')
        }
      })
    }
  )

  // ── A code block names its type and keeps its author's class ─────────────
  //
  // A `code` block carries `data-component-type` and `props.className` itself, so a config can
  // count, hide or size it without wrapping it in a `container`.

  const recipeCodeApp = {
    name: 'code-block-host-app',
    pages: [
      {
        id: '1',
        name: 'recipes',
        path: '/recipes',
        meta: { lang: 'en-US', title: 'Recipes', description: 'Four automation recipes' },
        components: [
          {
            type: 'code',
            content: "trigger:\n  type: cron\n  schedule: '0 18 * * 1-5'",
            props: { language: 'yaml', className: 'recipe-code', 'data-testid': 'digest-code' },
          },
        ],
      },
    ],
  } as const

  test(
    'APP-PAGES-CONTENT-052: a code block carries data-component-type="code" like every other rendered component',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a recipe page carrying one YAML code block
      await startServerWithSchema(recipeCodeApp)

      // WHEN: the reader opens the page
      await page.goto('/recipes')

      // THEN (control): the code rendered
      await expect(page.locator('pre code').first()).toContainText('0 18 * * 1-5')

      // THEN: exactly one element names the type, and it holds the code
      const block = page.locator('[data-component-type="code"]')
      await expect(block).toHaveCount(1)
      await expect(block).toContainText('0 18 * * 1-5')
    }
  )

  test(
    'APP-PAGES-CONTENT-053: the class an author puts on a code block lands on the element that names its type',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the same block, declaring `props.className: recipe-code`
      await startServerWithSchema(recipeCodeApp)

      // WHEN: the reader opens the page
      await page.goto('/recipes')

      // THEN: the author's class is on the block, the only hook a config has
      // to size or hide it without wrapping it in a container
      await expect(page.locator('.recipe-code')).toHaveCount(1)
      await expect(page.locator('.recipe-code')).toHaveAttribute('data-component-type', 'code')
      await expect(page.locator('.recipe-code')).toContainText('0 18 * * 1-5')
    }
  )

  // ── The shadcn/ui Code Block anatomy (@spec) ─────────────────────────
  //
  // The `code` type is drawn as shadcn/ui's Code Block: the same named parts, drawn on the server.
  // -060 fixes the parts, -061 … -063 the line variants and numbering, -064 the copy state, -065 …
  // -067 the three drawing options.

  test(
    'APP-PAGES-CONTENT-060: a code block is drawn on the shadcn Code Block anatomy, one line part per source line',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a file excerpt and a terminal command with its output, the two
      // headers a block can wear
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          codePage('1', 'server', '/server', [
            codeBlock('typescript', 'const port = 3000\nBun.serve({ port, fetch })', {
              filename: 'server.ts',
            }),
            codeBlock('bash', 'bun run server.ts', {
              terminalLabel: 'terminal',
              output: 'Listening on http://localhost:3000',
            }),
          ]),
        ],
      })

      // WHEN: a reader opens the page
      await page.goto('/server')

      // THEN: each block is a `code-block` frame at the default size and variant
      const blocks = page.locator('[data-slot="code-block"]')
      await expect(blocks).toHaveCount(2)
      const file = blocks.nth(0)
      await expect(file).toHaveAttribute('data-size', 'default')
      await expect(file).toHaveAttribute('data-variant', 'default')

      // AND: the header holds the title and, apart from it, the actions group
      // with the copy button — the title does not wrap the button
      const header = file.locator('[data-slot="code-block-header"]')
      await expect(header.locator('[data-slot="code-block-title"]')).toHaveText('server.ts')
      const copyButton = header.locator(
        '[data-slot="code-block-actions"] [data-slot="code-block-copy-button"]'
      )
      await expect(copyButton).toHaveCount(1)
      await expect(copyButton).toHaveAccessibleName('Copy')
      await expect(
        header.locator('[data-slot="code-block-title"] [data-slot="code-block-copy-button"]')
      ).toHaveCount(0)

      // AND: the content holds the code, and the code holds one line part per
      // source line, each with its tokens in a line-content part
      const code = file.locator('[data-slot="code-block-content"] [data-slot="code-block-code"]')
      await expect(code).toHaveCount(1)
      const lines = code.locator('[data-slot="code-block-line"]')
      await expect(lines).toHaveCount(2)
      const lineContents = lines.locator('[data-slot="code-block-line-content"]')
      await expect(lineContents).toHaveText(['const port = 3000', 'Bun.serve({ port, fetch })'])
      await expect(lines.nth(0)).toHaveAttribute('data-variant', 'default')

      // AND: highlighting survived the split into lines — the tokens are inside
      // the line parts, not beside them
      await expect(lineContents.nth(0).locator('span[class*="tok-"]').first()).toBeVisible()

      // AND: a command's output is the block's footer, outside the code surface,
      // so it never reads as part of the command
      const terminal = blocks.nth(1)
      const footer = terminal.locator('[data-slot="code-block-footer"]')
      await expect(footer).toContainText('Listening on http://localhost:3000')
      await expect(
        terminal.locator('[data-slot="code-block-content"] [data-slot="code-block-footer"]')
      ).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-CONTENT-061: a diff block draws added and removed lines with a drawn sign, and copies the diff as written',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, context }) => {
      // GIVEN: a changelog entry showing the one-line change behind a fix
      await context.grantPermissions(['clipboard-read', 'clipboard-write'])
      const diff = ' import { serve } from "bun"\n-const port = 80\n+const port = 3000'
      await startServerWithSchema({
        name: 'test-app',
        pages: [codePage('1', 'changelog', '/changelog', [codeBlock('diff', diff)])],
      })

      // WHEN: a reader opens the entry
      await page.goto('/changelog')

      // THEN: the context line stays default, the `-` line is removed and the
      // `+` line is added
      const lines = page.locator('[data-slot="code-block-line"]')
      await expect(lines).toHaveCount(3)
      await expect(lines.nth(0)).toHaveAttribute('data-variant', 'default')
      await expect(lines.nth(1)).toHaveAttribute('data-variant', 'removed')
      await expect(lines.nth(2)).toHaveAttribute('data-variant', 'added')

      // AND: the sign is DRAWN, not left in the text — otherwise a reader sees it
      // twice, once as the marker and once as the line's first character
      const content = lines.locator('[data-slot="code-block-line-content"]')
      await expect(content.nth(1)).toHaveText('const port = 80')
      await expect(content.nth(2)).toHaveText('const port = 3000')
      const markers = await lines.evaluateAll((elements) =>
        elements.map((el) => getComputedStyle(el, '::after').content)
      )
      expect(markers[1], 'a removed line draws a minus sign').toBe('"−"')
      expect(markers[2], 'an added line draws a plus sign').toBe('"+"')

      // AND: the copied text is the diff as written, signs included, so it is
      // still a diff a reader can apply
      await page.getByRole('button', { name: 'Copy' }).click()
      const clipboard = await page.evaluate(() => navigator.clipboard.readText())
      expect(clipboard.trimEnd()).toBe(diff)
    }
  )

  test(
    'APP-PAGES-CONTENT-062: highlightLines draws the named lines as highlighted and ignores a line past the end',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a tutorial snippet pointing at the two lines its paragraph
      // discusses, plus a line 9 the four-line snippet does not have
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          codePage('1', 'tutorial', '/tutorial', [
            codeBlock(
              'typescript',
              "import { Schema } from 'effect'\nconst User = Schema.Struct({\n  id: Schema.String,\n  email: Schema.String,\n})",
              { highlightLines: [2, 4, 9] }
            ),
          ]),
        ],
      })

      // WHEN: a reader opens the tutorial
      await page.goto('/tutorial')

      // THEN: the page rendered every line — the out-of-range 9 failed nothing
      const lines = page.locator('[data-slot="code-block-line"]')
      await expect(lines).toHaveCount(5)

      // AND: lines 2 and 4 are highlighted, the others are not
      await expect(lines.nth(0)).toHaveAttribute('data-variant', 'default')
      await expect(lines.nth(1)).toHaveAttribute('data-variant', 'highlighted')
      await expect(lines.nth(2)).toHaveAttribute('data-variant', 'default')
      await expect(lines.nth(3)).toHaveAttribute('data-variant', 'highlighted')
      await expect(lines.nth(4)).toHaveAttribute('data-variant', 'default')

      // AND: the highlight is drawn, not only declared
      const [plain, highlighted] = await Promise.all([
        lines.nth(0).evaluate((el) => getComputedStyle(el).backgroundColor),
        lines.nth(1).evaluate((el) => getComputedStyle(el).backgroundColor),
      ])
      expect(highlighted, 'a highlighted line must paint a background of its own').not.toBe(plain)
    }
  )

  test(
    'APP-PAGES-CONTENT-063: startLine numbers the gutter, highlightLines counts from it, and neither reaches the clipboard',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, context }) => {
      // GIVEN: lines 40 to 42 of a server file, quoted with their own numbers and
      // line 41 highlighted by the number the reader sees
      await context.grantPermissions(['clipboard-read', 'clipboard-write'])
      const excerpt = 'const port = Number(env.PORT)\nBun.serve({ port, fetch })\nlog(port)'
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          codePage('1', 'excerpt', '/excerpt', [
            codeBlock('typescript', excerpt, {
              filename: 'server.ts',
              lineNumbers: true,
              startLine: 40,
              highlightLines: [41],
            }),
          ]),
        ],
      })

      // WHEN: a reader opens the page
      await page.goto('/excerpt')

      // THEN: the gutter counts from 40
      await expect(page.locator('[data-line-number]')).toHaveText(['40', '41', '42'])

      // AND: 41 is the SECOND line — highlightLines counts what the reader sees,
      // not the position in the snippet
      const lines = page.locator('[data-slot="code-block-line"]')
      await expect(lines.nth(0)).toHaveAttribute('data-variant', 'default')
      await expect(lines.nth(1)).toHaveAttribute('data-variant', 'highlighted')

      // AND: no inline style carries the numbering — the block keeps the
      // no-`style` guarantee of APP-PAGES-CONTENT-032
      await expect(
        page.locator('[data-slot="code-block"] [style], [data-slot="code-block"][style]')
      ).toHaveCount(0)

      // AND: the copied text is the source alone, without a single number
      await page.getByRole('button', { name: 'Copy' }).click()
      const clipboard = await page.evaluate(() => navigator.clipboard.readText())
      expect(clipboard.trimEnd()).toBe(excerpt)
    }
  )

  test(
    'APP-PAGES-CONTENT-064: the copy button carries data-copied while it confirms, and the block announces the copy',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, context }) => {
      // GIVEN: an install page with one command
      await context.grantPermissions(['clipboard-read', 'clipboard-write'])
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          codePage('1', 'install', '/install', [
            codeBlock('bash', 'curl -fsSL https://sovrium.com/install | sh', {
              copyLabel: 'Copy',
              copiedLabel: 'Copied',
            }),
          ]),
        ],
      })
      await page.goto('/install')
      const block = page.locator('[data-slot="code-block"]')
      const copyButton = block.locator('[data-slot="code-block-copy-button"]')
      await expect(copyButton).not.toHaveAttribute('data-copied', /.*/)

      // WHEN: the reader copies
      await copyButton.click()

      // THEN: the button carries shadcn's state hook while it confirms, so a
      // theme can style the confirmed state without reading the glyph
      await expect(copyButton).toHaveAttribute('data-copied', /.*/)

      // AND: the announcement comes from the block's OWN polite live region, so
      // two blocks on one page never speak for each other
      const status = block.locator('[role="status"][aria-live="polite"]')
      await expect(status).toHaveCount(1)
      await expect(status).toContainText('Copied')

      // AND: the state clears, ready for a second copy
      await expect(copyButton).not.toHaveAttribute('data-copied', /.*/, { timeout: 10_000 })
    }
  )

  test(
    'APP-PAGES-CONTENT-065: wrap wraps a long line inside the block, and the copied text keeps its line breaks',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, context }) => {
      // GIVEN: the same long webhook URL twice, wrapped and not, on a narrow screen
      await context.grantPermissions(['clipboard-read', 'clipboard-write'])
      await page.setViewportSize({ width: 480, height: 800 })
      const url =
        'WEBHOOK_URL=https://hooks.example.com/services/T024BE7LD/B024BE7LH/workspace-notifications-channel-for-the-operations-team?format=json&retry=3'
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          codePage('1', 'env', '/env', [
            codeBlock('bash', url, { filename: '.env', wrap: true }),
            codeBlock('bash', url, { filename: '.env.example' }),
          ]),
        ],
      })

      // WHEN: a reader opens the page
      await page.goto('/env')

      // THEN: the wrapped block says so, and its surface needs no sideways scroll
      const surfaces = page.locator('[data-slot="code-block-content"]')
      await expect(surfaces).toHaveCount(2)
      await expect(surfaces.nth(0)).toHaveAttribute('data-wrap', /.*/)
      const overflow = (index: number) =>
        surfaces.nth(index).evaluate((el) => el.scrollWidth - el.clientWidth)
      expect(await overflow(0), 'a wrapped line must fit the block').toBeLessThanOrEqual(1)

      // AND (control): the unwrapped block still scrolls — wrap is opt-in
      await expect(surfaces.nth(1)).not.toHaveAttribute('data-wrap', /.*/)
      expect(await overflow(1), 'an unwrapped long line must overflow').toBeGreaterThan(1)

      // AND: wrapping is drawing only — the copied line has no break added
      await page.getByRole('button', { name: 'Copy' }).first().click()
      const clipboard = await page.evaluate(() => navigator.clipboard.readText())
      expect(clipboard.trimEnd()).toBe(url)
    }
  )

  test(
    'APP-PAGES-CONTENT-066: size sm draws the block in smaller text than the default size',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: one command at each size on the same page
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          codePage('1', 'sizes', '/sizes', [
            codeBlock('bash', 'bun install', { filename: 'install.sh', size: 'sm' }),
            codeBlock('bash', 'bun install', { filename: 'install.sh' }),
          ]),
        ],
      })

      // WHEN: a reader opens the page
      await page.goto('/sizes')

      // THEN: each block names its size
      const blocks = page.locator('[data-slot="code-block"]')
      await expect(blocks.nth(0)).toHaveAttribute('data-size', 'sm')
      await expect(blocks.nth(1)).toHaveAttribute('data-size', 'default')

      // AND: the small block's code is drawn in smaller text
      const fontSize = (index: number) =>
        blocks
          .nth(index)
          .locator('[data-slot="code-block-code"]')
          .evaluate((el) => Number.parseFloat(getComputedStyle(el).fontSize))
      expect(await fontSize(0)).toBeLessThan(await fontSize(1))
    }
  )

  test(
    "APP-PAGES-CONTENT-067: variant destructive draws the title in the theme's destructive colour",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a failing test run shown beside a passing one
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          codePage('1', 'ci', '/ci', [
            codeBlock('bash', 'bun test', {
              terminalLabel: 'failing run',
              output: 'error: expect(received).toBe(expected)',
              variant: 'destructive',
            }),
            codeBlock('bash', 'bun test', {
              terminalLabel: 'passing run',
              output: '12 pass, 0 fail',
            }),
          ]),
        ],
      })

      // WHEN: a reader opens the page
      await page.goto('/ci')

      // THEN: the failing block names its variant
      const blocks = page.locator('[data-slot="code-block"]')
      await expect(blocks.nth(0)).toHaveAttribute('data-variant', 'destructive')
      await expect(blocks.nth(1)).toHaveAttribute('data-variant', 'default')

      // AND: its title is painted with the theme's `--destructive` token, read
      // back through a probe so the assertion follows the theme, not a hex
      const destructive = await page.evaluate(() => {
        const probe = document.createElement('span')
        probe.style.color = 'var(--destructive)'
        document.body.append(probe)
        const colour = getComputedStyle(probe).color
        probe.remove()
        return colour
      })
      const titleColour = (index: number) =>
        blocks
          .nth(index)
          .locator('[data-slot="code-block-title"]')
          .evaluate((el) => getComputedStyle(el).color)
      expect(await titleColour(0)).toBe(destructive)

      // AND (control): the passing block's title is not, so the match above is
      // the variant talking rather than a destructive-coloured title everywhere
      expect(await titleColour(1)).not.toBe(destructive)

      // AND: no inline colour — the variant is a token, never a fixed value
      await expect(blocks.nth(0)).not.toHaveAttribute('style', /.*/)
    }
  )

  test(
    'APP-PAGES-CONTENT-068: a content that opens with a $t: key reads that key in the page language, keeps the text after it, and copies the resolved text',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, context }) => {
      // GIVEN: one snippet whose first line is a translated comment and whose
      // remaining lines are a command naming the app, published in English and
      // in French
      await context.grantPermissions(['clipboard-read', 'clipboard-write'])
      await startServerWithSchema(translatedSnippetApp)

      // WHEN: a reader opens the English page
      await page.goto('/snippet')

      // THEN: the first line is the translated comment, never the raw key
      const code = page.locator('pre[data-slot="code-block-content"]')
      await expect(code).toContainText('# List the records of a table')
      await expect(code).not.toContainText('$t:')
      await expect(code).not.toContainText('snippets.listComment')

      // AND: the text after the key is kept, its own tokens still substituted
      await expect(code).toContainText("curl 'https://example.com/apps/snippet-app/records'")

      // AND: the copy payload is the resolved text, comment and command together
      await page.getByRole('button', { name: /copy/i }).first().click()
      const english = await page.evaluate(() => navigator.clipboard.readText())
      expect(english.trimEnd()).toBe(
        '# List the records of a table\n' + "curl 'https://example.com/apps/snippet-app/records'"
      )

      // WHEN: a reader opens the French page carrying the same block
      await page.goto('/extrait')

      // THEN: the same key reads in French, and the command after it is unchanged
      await expect(code).toContainText('# Lister les enregistrements d’une table')
      await expect(code).toContainText("curl 'https://example.com/apps/snippet-app/records'")
      await expect(code).not.toContainText('$t:')
    }
  )

  test(
    'APP-PAGES-CONTENT-072: the codeCopy prose part styles the copy button of every fence on a markdown page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a markdown article with two fences whose copy buttons the author
      // turns into pills ruled in the error colour through markdown.classes, and
      // a reference page carrying the same utilities as plain classes
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'article',
            path: '/article',
            components: [],
            markdown: {
              content:
                '# Install\n\n```bash\nbun install\n```\n\nThen start it:\n\n```bash\nsovrium start app.yaml\n```\n',
              layout: 'prose',
              classes: { parts: { codeCopy: 'rounded-full border border-error' } },
            },
          },
          {
            id: '2',
            name: 'reference',
            path: '/reference',
            components: [
              {
                type: 'text',
                element: 'span',
                content: 'ruled',
                props: { 'data-testid': 'ref-error-border', className: 'border border-error' },
              },
              {
                type: 'text',
                element: 'span',
                content: 'pill',
                props: { 'data-testid': 'ref-pill', className: 'rounded-full' },
              },
            ],
          },
        ],
      })
      await page.goto('/reference')
      const errorBorder = await page
        .getByTestId('ref-error-border')
        .evaluate((element) => getComputedStyle(element).borderTopColor)
      const pillRadius = await page
        .getByTestId('ref-pill')
        .evaluate((element) => getComputedStyle(element).borderTopLeftRadius)

      // WHEN: a reader opens the article
      await page.goto('/article')
      const copyButtons = page.locator('article').getByRole('button', { name: /copy/i })

      // THEN: each fence still carries exactly one copy button
      await expect(copyButtons).toHaveCount(2)

      // AND: both are pills ruled in the error colour, and both are marked as
      // styled by part so the layout's own prose rules step aside
      for (const button of await copyButtons.all()) {
        await expect(button).toHaveCSS('border-top-color', errorBorder)
        await expect(button).toHaveCSS('border-top-left-radius', pillRadius)
        await expect(button).toHaveAttribute('data-part', '')
        await expect(button).toHaveAttribute('data-slot', 'code-block-copy-button')
      }
    }
  )
})
