/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import AxeBuilder from '@axe-core/playwright'
import { test, expect } from '@/specs/fixtures'
import { expectBoxShadowDrawn, expectTokenBound } from '@/specs/fixtures/token-contract'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for code-block chrome (file + terminal frames, command output)
 *
 * Source: src/domain/models/app/pages/components/component-types/content/code-element.ts
 *
 * The `code` component gains chrome: a header bar naming a file, or marking the
 * block as a terminal session, and an `output` block for what a command prints.
 * All six fields sit at the component TOP LEVEL (siblings of `props`), because
 * `props` is an open record where a typo validates silently. Renderers read
 * `component.codeFrame`, never `elementProps.codeFrame` — and because top-level
 * fields are NOT reached by `$t:` substitution, a translatable `filename`,
 * `terminalLabel`, `copyLabel` or `copiedLabel` must be resolved in the renderer
 * with `resolveTranslationPattern` from `@/domain/utils/translation-resolver`
 * (precedent: `auth-form-renderer.tsx`).
 *
 * ## Frame precedence (asserted across -036 and -039)
 *
 *   1. an explicit `codeFrame` wins — including `'none'`, which suppresses
 *      chrome that would otherwise be inferred;
 *   2. else `filename` present ⇒ `'file'`;
 *   3. else `output` present ⇒ `'terminal'`;
 *   4. else `'none'`.
 *
 * ## Locator hazard
 *
 * A framed block carrying `output` puts TWO `<pre>` elements on the page, so a
 * bare `page.locator('pre')` is a strict-mode violation. Every locator below is
 * scoped — to `[data-code-command]`, `[data-code-output]`, or a `figure`.
 *
 * Every criterion here reads behaviour — `data-code-*`, `data-slot`, roles and
 * the clipboard — and none reads a class or names the recipe that draws the
 * frame, so the frame's styling can move to shadcn utilities (-057) and its
 * recipe be retired without touching this file.
 */

/** The install-step block this chrome was built for: a command plus what it prints. */
const INSTALL_STEP = {
  type: 'code' as const,
  props: { language: 'bash' },
  terminalLabel: 'terminal',
  content: 'sovrium init hello-world',
  output: 'Created hello-world.yaml\nRun sovrium start hello-world.yaml to boot it.',
}

/** A config-file block: named, so a reader knows where the snippet goes. */
const CONFIG_FILE = {
  type: 'code' as const,
  props: { language: 'yaml' },
  filename: 'hello-world.yaml',
  content: 'name: hello-world\npages:\n  - name: home\n    path: /\n',
}

/**
 * APP-PAGES-CONTENT-057 — the config-file block, read on shadcn's part names:
 * the figure is `code-block` on the card ground with a ring for its edge, its
 * header `code-block-header`, the filename `code-block-filename`, the copy
 * control `code-block-copy-button` drawn as shadcn/ui's ghost Button, and the
 * command `<pre>` `code-block-content`.
 * Every `data-code-*` name the criteria above read stays beside them.
 */
async function expectCodeFrameAnatomy(page: Page): Promise<void> {
  const frame = page.getByRole('figure', { name: 'hello-world.yaml' })
  await expect(frame).toHaveAttribute('data-slot', 'code-block')
  await expect(frame).toHaveAttribute('data-code-frame', 'file')
  await expectTokenBound(frame, 'background-color', ['--color-card', '--card'], {
    message: 'the frame is drawn on the card ground',
  })
  await expectBoxShadowDrawn(frame, true, { message: 'the frame edge is a ring' })

  const header = frame.locator('[data-slot="code-block-header"]')
  await expect(header).toHaveCount(1)
  await expectTokenBound(header, 'color', ['--color-muted-foreground', '--muted-foreground'], {
    message: 'the header reads in the muted foreground',
  })
  const filename = header.locator('[data-slot="code-block-filename"]')
  await expect(filename).toHaveText('hello-world.yaml')
  await expect(filename).toHaveAttribute('data-code-filename', 'true')

  const copy = header.getByRole('button', { name: /copy/i })
  // shadcn/ui's Code Block names its copy control `code-block-copy-button`
  // (DEC-643); it is still drawn as base-nova's ghost `icon-xs` Button.
  await expect(copy).toHaveAttribute('data-slot', 'code-block-copy-button')
  await expect(copy).toHaveAttribute('data-variant', 'ghost')
  await expect(copy).toHaveAttribute('data-size', 'icon-xs')
  await expect(copy).toHaveAttribute('data-copy-code', 'true')

  const content = frame.locator('pre[data-slot="code-block-content"]')
  await expect(content).toHaveCount(1)
  await expect(content).toHaveAttribute('data-code-command', 'true')
  await expect(content).toContainText('name: hello-world')
}

/** The bare control: unframed and not copyable, so it has nothing to put in a header. */
const BARE_SNIPPET = {
  type: 'code' as const,
  props: { language: 'yaml', 'data-testid': 'bare-snippet' },
  codeFrame: 'none' as const,
  copy: false,
  content: 'name: hello-world',
}

/**
 * A config line longer than a phone is wide: at 390 px a frame is about 340 px
 * across, and this line is about twice that, so the block has to scroll sideways.
 */
const LONG_FIELD_LINE =
  'fields: [ { kind: table-field, column: name, label: Your name, required: true, placeholder: Ada Lovelace, helpText: As it should appear on the badge } ]'

/** Three blocks too wide for a phone: a named file, a terminal session, and a bare snippet. */
const OVERFLOWING_BLOCKS = [
  {
    type: 'code' as const,
    props: { language: 'yaml' },
    filename: 'badge-form.yaml',
    content: LONG_FIELD_LINE,
  },
  {
    type: 'code' as const,
    props: { language: 'bash' },
    terminalLabel: 'Install',
    content:
      'sovrium init badge-desk --template crm --database postgres://sovrium@localhost:5432/badge_desk --port 4010',
  },
  {
    type: 'code' as const,
    props: { language: 'yaml' },
    codeFrame: 'none' as const,
    content: LONG_FIELD_LINE,
  },
]

/** A phone-width viewport, narrower than every long line above. */
const PHONE_VIEWPORT = { width: 390, height: 844 }

/** The command `<pre>` of the n-th code block on the page. */
const commandPre = (page: Page, index: number) => page.locator('pre[data-code-command]').nth(index)

/** The fade painted over a block's scrolling code, as the browser computed it. */
async function readEdgeCue(page: Page, index: number): Promise<string> {
  return commandPre(page, index).evaluate((pre) => {
    const style = getComputedStyle(pre)
    const mask = style.maskImage || style.getPropertyValue('-webkit-mask-image')
    return mask === '' ? 'none' : mask
  })
}

/** A changelog entry showing a one-line fix as a diff. */
const CHANGELOG_DIFF_APP = {
  name: 'test-app',
  pages: [
    {
      id: '1',
      name: 'changelog',
      path: '/changelog',
      components: [
        {
          type: 'code' as const,
          props: { language: 'diff' },
          filename: 'server.ts',
          content: ' import { serve } from "bun"\n-const port = 80\n+const port = 3000',
        },
      ],
    },
  ],
}

/**
 * The drawn `+` of the page's one added line starts at least 6px in from the
 * frame's edge and ends before the line's code text begins.
 */
async function expectDiffSignInset(page: Page): Promise<void> {
  const added = page.locator('[data-slot="code-block-line"][data-variant="added"]')
  await expect(added).toHaveCount(1)
  const geometry = await added.evaluate((line) => {
    const frame = line.closest('[data-slot="code-block"]')
    const text = line.querySelector('[data-slot="code-block-line-content"]')
    if (frame === null || text === null) throw new Error('the diff line lost its frame or text')
    const marker = getComputedStyle(line, '::after')
    const canvas = document.createElement('canvas').getContext('2d')
    if (canvas === null) throw new Error('2d canvas context unavailable')
    canvas.font = `${marker.fontWeight} ${marker.fontSize} ${marker.fontFamily}`
    const markerStart =
      line.getBoundingClientRect().left +
      Number.parseFloat(marker.left) -
      frame.getBoundingClientRect().left
    return {
      content: marker.content,
      markerStart,
      markerEnd: markerStart + canvas.measureText('+').width,
      textStart: text.getBoundingClientRect().left - frame.getBoundingClientRect().left,
    }
  })
  expect(geometry.content).toBe('"+"')
  expect(geometry.markerStart, 'the + is inset from the frame edge').toBeGreaterThanOrEqual(6)
  expect(geometry.markerEnd, 'the + ends before the code starts').toBeLessThanOrEqual(
    geometry.textStart
  )
}

test.describe('US-PAGES-LAYOUT-CONTENT-BLOCKS-008: Code Block Chrome', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-CONTENT-036: a filename draws a file frame and is rendered OUTSIDE pre code',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a config snippet named after the file it belongs in, with NO
      // explicit codeFrame — precedence step 2 must infer the file frame
      await startServerWithSchema({
        name: 'test-app',
        pages: [{ id: '1', name: 'docs', path: '/docs', components: [CONFIG_FILE] }],
      })

      // WHEN: a reader visits the page
      await page.goto('/docs')

      // THEN: the frame is drawn and the filename is shown
      const frame = page.locator('[data-code-frame="file"]')
      await expect(frame).toBeVisible()
      await expect(page.locator('[data-code-filename]')).toHaveText('hello-world.yaml')

      // AND — the assertion this test exists for — the filename node lives
      // OUTSIDE `pre code`. Inside it, the filename would be selected by a
      // select-all-and-copy and pasted into the reader's editor as a stray first
      // line, silently breaking the config it was meant to name.
      await expect(page.locator('pre code [data-code-filename]')).toHaveCount(0)
      await expect(page.locator('pre code')).not.toContainText('hello-world.yaml')
    }
  )

  test(
    'APP-PAGES-CONTENT-037: the filename labels the code block for assistive technology',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: two named snippets on one page — the case where an unlabelled
      // block leaves a screen-reader user unable to tell them apart
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs',
            components: [
              CONFIG_FILE,
              {
                type: 'code',
                props: { language: 'typescript' },
                filename: 'app.ts',
                content: "export default { name: 'hello-world' }",
              },
            ],
          },
        ],
      })

      // WHEN: a reader visits the page
      await page.goto('/docs')

      // THEN: each block is a labelled figure whose accessible name is its
      // filename. The filename is not merely painted on screen — it is wired as
      // the block's name, so a screen-reader user hears which file they are in
      // before hearing its contents.
      await expect(page.getByRole('figure', { name: 'hello-world.yaml' })).toBeVisible()
      await expect(page.getByRole('figure', { name: 'app.ts' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-CONTENT-038: a terminal frame marks the block as a shell session without a prompt glyph',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a command block explicitly framed as a terminal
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
                codeFrame: 'terminal',
                terminalLabel: 'terminal',
                content: 'curl -fsSL https://sovrium.com/install | sh',
              },
            ],
          },
        ],
      })

      // WHEN: a reader visits the page
      await page.goto('/install')

      // THEN: the block is marked as a terminal session, so a reader knows the
      // content is something to run rather than a file to save
      await expect(page.locator('[data-code-terminal]')).toBeVisible()
      await expect(page.locator('[data-code-frame="terminal"]')).toBeVisible()
      await expect(page.locator('[data-code-terminal]')).toContainText('terminal')

      // AND: no prompt glyph is rendered inside the code. A decorative `$` would
      // be swept up by both the copy button and a manual selection, and the
      // reader would paste `$ curl …` into their shell and get "command not
      // found: $".
      await expect(page.locator('[data-code-command] code')).toHaveText(
        'curl -fsSL https://sovrium.com/install | sh'
      )
      await expect(page.locator('[data-code-command] code')).not.toContainText('$')
    }
  )

  test(
    'APP-PAGES-CONTENT-039: output renders as a second pre inside the SAME frame, distinguishable from the command',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a command and its output, with NO explicit codeFrame —
      // precedence step 3 must infer the terminal frame, because only a command
      // has output
      await startServerWithSchema({
        name: 'test-app',
        pages: [{ id: '1', name: 'install', path: '/install', components: [INSTALL_STEP] }],
      })

      // WHEN: a reader visits the page
      await page.goto('/install')

      // THEN: the terminal frame was inferred from `output` alone
      await expect(page.locator('[data-code-frame="terminal"]')).toBeVisible()

      // AND: command and output are two separate <pre> blocks — this is why a
      // bare `page.locator('pre')` is strict-mode ambiguous on such a page
      const frame = page.getByRole('figure').first()
      await expect(frame.locator('pre')).toHaveCount(2)

      // AND: they are distinguishable, so styling and the copy payload can treat
      // them differently rather than seeing one undifferentiated blob
      await expect(page.locator('[data-code-command]')).toContainText('sovrium init hello-world')
      await expect(page.locator('[data-code-output]')).toContainText('Created hello-world.yaml')

      // AND: both sit inside ONE frame — the output belongs to its command
      // visually, not to a detached block further down the page
      await expect(frame.locator('[data-code-command]')).toHaveCount(1)
      await expect(frame.locator('[data-code-output]')).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-CONTENT-040: the copy payload is the command ONLY, excluding output and filename',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, context }) => {
      // GIVEN: clipboard permission, and one page holding both framed shapes —
      // a command with output, and a named config file
      await context.grantPermissions(['clipboard-read', 'clipboard-write'])
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          { id: '1', name: 'install', path: '/install', components: [INSTALL_STEP, CONFIG_FILE] },
        ],
      })
      await page.goto('/install')

      // WHEN: the reader copies the command block
      const terminalFrame = page.locator('[data-code-frame="terminal"]')
      await terminalFrame.getByRole('button', { name: /copy/i }).click()

      // THEN: the clipboard holds the command — and NOTHING else. This is the
      // assertion the whole frame design turns on: a reader pastes into a shell,
      // and a payload polluted with the printed output would run
      // `Created hello-world.yaml` as a second command. A renderer that naively
      // copies the frame's textContent satisfies every other assertion in this
      // file and fails here.
      const commandClipboard = await page.evaluate(() => navigator.clipboard.readText())
      expect(commandClipboard.trim()).toBe('sovrium init hello-world')
      expect(commandClipboard).not.toContain('Created hello-world.yaml')
      expect(commandClipboard).not.toContain('terminal')

      // WHEN: the reader copies the named config block instead
      const fileFrame = page.locator('[data-code-frame="file"]')
      await fileFrame.getByRole('button', { name: /copy/i }).click()

      // THEN: the payload is the file's contents, with the filename header
      // excluded — pasting must yield valid YAML, not YAML preceded by its own
      // name
      const fileClipboard = await page.evaluate(() => navigator.clipboard.readText())
      expect(fileClipboard).toContain('name: hello-world')
      expect(fileClipboard).not.toContain('hello-world.yaml')
    }
  )

  /**
   * A three-line snippet, deliberately without a trailing newline so the
   * expected gutter count is unambiguously 3.
   */
  const NUMBERED_BLOCK = {
    type: 'code' as const,
    props: { language: 'yaml', 'data-testid': 'numbered-block' },
    lineNumbers: true,
    content: 'name: hello-world\npages:\n  - name: home',
  }

  /** The same three lines with no gutter asked for — the control. */
  const PLAIN_BLOCK = {
    type: 'code' as const,
    props: { language: 'yaml', 'data-testid': 'plain-block' },
    content: 'name: hello-world\npages:\n  - name: home',
  }

  test(
    'APP-PAGES-CONTENT-048: lineNumbers draws one addressable number per line, excluded from the copy payload',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, context }) => {
      // GIVEN: one page holding the same three lines twice — once asking for a
      // gutter, once not
      await context.grantPermissions(['clipboard-read', 'clipboard-write'])
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'numbered',
            path: '/numbered',
            components: [NUMBERED_BLOCK, PLAIN_BLOCK],
          },
        ],
      })

      // WHEN: the page is rendered
      await page.goto('/numbered')

      // POSITIVE CONTROL — both blocks are located by a testid rather than by
      // anything this criterion is testing, so the control proves the page
      // rendered independently of whether the feature works. Locating the
      // numbered block by `[data-line-numbers]` would fail for the SAME reason
      // as the gutter assertions and prove nothing about either.
      const numbered = page.getByTestId('numbered-block')
      const plain = page.getByTestId('plain-block')
      await expect(numbered).toBeVisible()
      await expect(plain).toBeVisible()
      await expect(numbered).toContainText('name: hello-world')
      await expect(plain).toContainText('name: hello-world')

      // THEN: the declared top-level field reaches the styling hook. A renderer reading it off the
      // open `props` bag would see nothing, and this is the assertion that says so.
      await expect(numbered).toHaveAttribute('data-line-numbers', 'true')
      await expect(plain).not.toHaveAttribute('data-line-numbers', 'true')

      // THEN: the gutter is DRAWN — one addressable number per line.
      //
      // THE CONTRACT: a line-numbered block renders one `[data-line-number]` element per line,
      // addressable by its own number exactly as a bar is by `data-bar-key` and this file's own
      // command and output are by `data-code-command` / `data-code-output`.
      //
      // This deliberately rules out a pure CSS-counter gutter (`::before` with
      // `content: counter(...)`). A counter-generated number cannot be counted,
      // addressed, or asserted absent from a clipboard payload, so a block whose
      // gutter silently stopped rendering would be indistinguishable from one
      // that never had it — which is precisely the failure this criterion
      // exists to make observable.
      const gutterNumbers = numbered.locator('[data-line-number]')
      await expect(gutterNumbers).toHaveCount(3)
      await expect(gutterNumbers.first()).toHaveText('1')
      await expect(gutterNumbers.last()).toHaveText('3')

      // THEN: the control block, which asked for no gutter, draws none — so the
      // count above is a consequence of `lineNumbers` and not of every code
      // block gaining numbers
      await expect(plain.locator('[data-line-number]')).toHaveCount(0)

      // WHEN: the reader copies the numbered block.
      //
      // Scoped to the enclosing FRAME, not to the `<pre>`: the copy button sits
      // in the frame header, above the code (so that on a narrow viewport it does not cover the
      // first line's trailing tokens), so a `<pre>`-scoped lookup can never find it. -040 above
      // reaches it the same way, through `[data-code-frame="terminal"]`.
      await page
        .locator('figure', { has: page.getByTestId('numbered-block') })
        .getByRole('button', { name: /copy/i })
        .click()

      // THEN: the payload is the code and NOTHING of the gutter. Line numbers
      // are chrome, like the filename header of -040: pasted into an editor as
      // a leading column they break the snippet they were meant to help read.
      const clipboard = await page.evaluate(() => navigator.clipboard.readText())
      expect(clipboard).toContain('name: hello-world')
      expect(clipboard).toContain('  - name: home')
      expect(clipboard.split('\n')[0]).toBe('name: hello-world')
      expect(clipboard).not.toMatch(/^\s*1\s/)
    }
  )

  test(
    'APP-PAGES-CONTENT-041: the frame is server-rendered and carries no inline style',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a framed command block with output
      await startServerWithSchema({
        name: 'test-app',
        pages: [{ id: '1', name: 'install', path: '/install', components: [INSTALL_STEP] }],
      })

      // WHEN: the raw server response is read, with no browser and no JavaScript
      // involved at all
      const html = await (await page.request.get('/install')).text()

      // THEN: the chrome is already there. The frame is content, not an
      // enhancement: a crawler, a reader with scripts blocked, and the SSR-built
      // public search index must all see the command and its output.
      expect(html).toContain('data-code-frame="terminal"')
      expect(html).toContain('data-code-command')
      expect(html).toContain('data-code-output')

      // The command is asserted against the response's TEXT, not against its raw
      // markup: SSR syntax highlighting necessarily splits a line into per-token
      // `<span class="tok-…">` elements (APP-PAGES-CONTENT-029 requires exactly
      // that), so `sovrium init hello-world` is never a contiguous substring of a
      // highlighted block's HTML. Stripping tags keeps the claim this test exists
      // to make — the command is readable in the server response, with no browser
      // and no JavaScript — without contradicting the token contract.
      const responseText = html.replace(/<[^>]+>/g, '')
      expect(responseText).toContain('sovrium init hello-world')
      expect(responseText).toContain('Created hello-world.yaml')

      // AND: nothing in the frame carries an inline `style` attribute. Colouring
      // is class- and CSS-variable-based, because the canonical
      // `sanitizeRichTextHTML` allowlist (security rule S2) keeps `class` on
      // pre/code/span but DROPS `style` — a renderer that styled inline would
      // have its chrome silently stripped.
      await page.goto('/install')
      const inlineStyled = page.locator(
        '[data-code-frame] [style], [data-code-frame][style], [data-code-frame] pre[style]'
      )
      await expect(inlineStyled).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-CONTENT-057: a framed code block is drawn on the card surface and names its frame, header, filename, copy button and code with shadcn/ui part names',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a named config file, and beside it a snippet that is neither
      // framed nor copyable
      await startServerWithSchema({
        name: 'test-app',
        pages: [{ id: '1', name: 'docs', path: '/docs', components: [CONFIG_FILE, BARE_SNIPPET] }],
      })

      // WHEN: a reader visits the page
      await page.goto('/docs')

      // THEN: the framed block wears the card surface and shadcn's part names
      await expectCodeFrameAnatomy(page)

      // AND: a block with no filename, no terminal marker and no copy button
      // draws no header at all, rather than an empty bar
      await expect(page.getByTestId('bare-snippet')).toBeVisible()
      await expect(page.locator('[data-slot="code-block-header"]')).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-CONTENT-069: a code block wider than its frame is a focusable region named after its file, its terminal, or "Code"',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a guide holding a config file, an install command and a bare
      // snippet, each with a line longer than a phone is wide
      await page.setViewportSize(PHONE_VIEWPORT)
      await startServerWithSchema({
        name: 'test-app',
        pages: [{ id: '1', name: 'guide', path: '/guide', components: OVERFLOWING_BLOCKS }],
      })

      // WHEN: a reader opens the guide on a phone
      await page.goto('/guide')
      const fileCode = commandPre(page, 0)
      await expect(fileCode).toBeVisible()
      expect(
        await fileCode.evaluate((pre) => pre.scrollWidth - pre.clientWidth),
        'the long line really is wider than the frame'
      ).toBeGreaterThan(40)

      // THEN: each scrolling code surface is a region a keyboard can reach,
      // named after what the block is: the file, the terminal session, or
      // "Code" for a block that names nothing
      for (const [index, name] of ['badge-form.yaml', 'Install', 'Code'].entries()) {
        const pre = commandPre(page, index)
        await expect(pre).toHaveAttribute('tabindex', '0')
        await expect(pre).toHaveAttribute('role', 'region')
        await expect(pre).toHaveAccessibleName(name)
      }
      await expect(page.getByRole('region', { name: 'badge-form.yaml' })).toBeVisible()

      // WHEN: a keyboard user tabs into the config file's code
      const copyFile = page
        .getByRole('figure', { name: 'badge-form.yaml' })
        .getByRole('button', { name: /copy/i })
      await copyFile.focus()
      await page.keyboard.press('Tab')

      // THEN: the code takes focus with a visible ring
      await expect(fileCode).toBeFocused()
      const ring = await fileCode.evaluate((pre) => {
        const style = getComputedStyle(pre)
        return { outline: style.outlineStyle, shadow: style.boxShadow }
      })
      expect(
        ring.outline !== 'none' || ring.shadow !== 'none',
        `a focused code region draws a ring (outline ${ring.outline}, shadow ${ring.shadow})`
      ).toBe(true)

      // AND: the arrow keys bring the end of the long line into view
      expect(await fileCode.evaluate((pre) => pre.scrollLeft)).toBe(0)
      await page.keyboard.press('ArrowRight')
      await page.keyboard.press('ArrowRight')
      await page.keyboard.press('ArrowRight')
      await expect.poll(() => fileCode.evaluate((pre) => pre.scrollLeft)).toBeGreaterThan(0)

      // AND: an accessibility scan finds no scrolling region a keyboard cannot reach
      const scan = await new AxeBuilder({ page })
        .withRules(['scrollable-region-focusable'])
        .analyze()
      expect(scan.violations.map((violation) => violation.id)).toEqual([])
    }
  )

  test(
    'APP-PAGES-CONTENT-070: a code block that scrolls shows a fade at its trailing edge, and a block that fits gets no fade, tab stop or region',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a guide holding a long config line and, below it, a one-line
      // command that fits comfortably on a phone
      await page.setViewportSize(PHONE_VIEWPORT)
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'guide',
            path: '/guide',
            components: [
              OVERFLOWING_BLOCKS[0],
              {
                type: 'code',
                props: { language: 'bash' },
                terminalLabel: 'Start',
                content: 'sovrium start app.yaml',
              },
            ],
          },
        ],
      })

      // WHEN: a reader opens the guide on a phone, before touching anything
      await page.goto('/guide')
      const longCode = commandPre(page, 0)
      const shortCode = commandPre(page, 1)
      await expect(shortCode).toBeVisible()
      expect(
        await shortCode.evaluate((pre) => pre.scrollWidth - pre.clientWidth)
      ).toBeLessThanOrEqual(1)

      // THEN: the long block shows that its line goes on — a fade over its
      // trailing edge, painted at rest (a scrollbar alone is hidden until the
      // reader scrolls on most systems, so it is no cue)
      await expect.poll(() => readEdgeCue(page, 0)).toContain('gradient')

      // AND: the short block shows no fade, adds no tab stop and is no region,
      // so a page of short snippets does not fill the tab order
      expect(await readEdgeCue(page, 1)).toBe('none')
      await expect(shortCode).not.toHaveAttribute('tabindex', /.*/)
      await expect(shortCode).not.toHaveAttribute('role', /.*/)

      // AND: a long block that stops overflowing on a wide screen drops the
      // cue and the tab stop with it
      await page.setViewportSize({ width: 1600, height: 900 })
      await expect
        .poll(() => longCode.evaluate((pre) => pre.scrollWidth - pre.clientWidth))
        .toBeLessThanOrEqual(1)
      await expect.poll(() => readEdgeCue(page, 0)).toBe('none')
      await expect(longCode).not.toHaveAttribute('tabindex', /.*/)
    }
  )

  test(
    'APP-PAGES-CONTENT-071: the sign of a diff line sits inset from the frame edge and ends before the code it marks',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a changelog entry showing a one-line fix as a diff
      await startServerWithSchema(CHANGELOG_DIFF_APP)

      // WHEN: a reader opens the entry
      await page.goto('/changelog')

      // THEN: the drawn `+` starts a few pixels in from the frame's edge rather
      // than flush against it, and ends before the code text begins
      await expectDiffSignInset(page)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-CONTENT-CHROME-REGRESSION: a reader can follow a framed install step and copy just the command',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page, context }) => {
      // GIVEN: one page holding both framed shapes, plus clipboard permission
      await context.grantPermissions(['clipboard-read', 'clipboard-write'])
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          { id: '1', name: 'install', path: '/install', components: [INSTALL_STEP, CONFIG_FILE] },
        ],
      })

      await test.step('APP-PAGES-CONTENT-041: the frame is server-rendered without inline style', async () => {
        const html = await (await page.request.get('/install')).text()
        expect(html).toContain('data-code-frame="terminal"')
        expect(html).toContain('Created hello-world.yaml')
        await page.goto('/install')
        await expect(page.locator('[data-code-frame] [style]')).toHaveCount(0)
      })

      await test.step('APP-PAGES-CONTENT-036: a filename draws a file frame outside pre code', async () => {
        await expect(page.locator('[data-code-frame="file"]')).toBeVisible()
        await expect(page.locator('[data-code-filename]')).toHaveText('hello-world.yaml')
        await expect(page.locator('pre code [data-code-filename]')).toHaveCount(0)
      })

      await test.step('APP-PAGES-CONTENT-037: the filename labels the block for assistive technology', async () => {
        await expect(page.getByRole('figure', { name: 'hello-world.yaml' })).toBeVisible()
      })

      await test.step('APP-PAGES-CONTENT-038: a terminal frame marks a shell session with no prompt glyph', async () => {
        await expect(page.locator('[data-code-terminal]')).toBeVisible()
        await expect(page.locator('[data-code-command] code').first()).not.toContainText('$')
      })

      await test.step('APP-PAGES-CONTENT-039: output renders as a second pre in the same frame', async () => {
        await expect(page.locator('[data-code-output]')).toContainText('Created hello-world.yaml')
        await expect(page.getByRole('figure').first().locator('pre')).toHaveCount(2)
      })

      await test.step('APP-PAGES-CONTENT-040: the copy payload is the command only', async () => {
        await page
          .locator('[data-code-frame="terminal"]')
          .getByRole('button', { name: /copy/i })
          .click()
        const clipboard = await page.evaluate(() => navigator.clipboard.readText())
        expect(clipboard.trim()).toBe('sovrium init hello-world')
        expect(clipboard).not.toContain('Created hello-world.yaml')
      })

      await test.step('APP-PAGES-CONTENT-057: the framed block wears the card surface and shadcn part names', async () => {
        await expectCodeFrameAnatomy(page)
      })

      {
        await test.step('APP-PAGES-CONTENT-CHROME-REGRESSION-2: a reader can read a numbered snippet and copy it without the numbers', async () => {
          await context.grantPermissions(['clipboard-read', 'clipboard-write'])
          await startServerWithSchema(
            {
              name: 'test-app',
              pages: [
                {
                  id: '1',
                  name: 'numbered',
                  path: '/numbered',
                  components: [NUMBERED_BLOCK, PLAIN_BLOCK],
                },
              ],
            },
            { freshDatabase: true }
          )
          await page.goto('/numbered')
        })

        await test.step('APP-PAGES-CONTENT-048: lineNumbers draws one addressable number per line, excluded from the copy payload', async () => {
          const numbered = page.getByTestId('numbered-block')
          await expect(numbered).toBeVisible()

          const gutterNumbers = numbered.locator('[data-line-number]')
          await expect(gutterNumbers).toHaveCount(3)
          await expect(gutterNumbers.first()).toHaveText('1')
          await expect(page.getByTestId('plain-block').locator('[data-line-number]')).toHaveCount(0)

          // Frame-scoped, for the reason -048 gives: the copy button lives in
          // the header, which is a sibling of the `<pre>` and not inside it.
          await page
            .locator('figure', { has: page.getByTestId('numbered-block') })
            .getByRole('button', { name: /copy/i })
            .click()
          const clipboard = await page.evaluate(() => navigator.clipboard.readText())
          expect(clipboard).toContain('name: hello-world')
          expect(clipboard.split('\n')[0]).toBe('name: hello-world')
        })
      }

      {
        // One phone-width guide serves both scroll criteria: the three long
        // blocks of -069, then the short command -070 compares them against.
        const SHORT_COMMAND = {
          type: 'code' as const,
          props: { language: 'bash' },
          terminalLabel: 'Start',
          content: 'sovrium start app.yaml',
        }

        await test.step('APP-PAGES-CONTENT-069: a code block wider than its frame is a focusable region named after its file, its terminal, or "Code"', async () => {
          await page.setViewportSize(PHONE_VIEWPORT)
          await startServerWithSchema(
            {
              name: 'test-app',
              pages: [
                {
                  id: '1',
                  name: 'guide',
                  path: '/guide',
                  components: [...OVERFLOWING_BLOCKS, SHORT_COMMAND],
                },
              ],
            },
            { freshDatabase: true }
          )
          await page.goto('/guide')
          const fileCode = commandPre(page, 0)
          await expect(fileCode).toBeVisible()
          for (const [index, name] of ['badge-form.yaml', 'Install', 'Code'].entries()) {
            const pre = commandPre(page, index)
            await expect(pre).toHaveAttribute('tabindex', '0')
            await expect(pre).toHaveAttribute('role', 'region')
            await expect(pre).toHaveAccessibleName(name)
          }
          await page
            .getByRole('figure', { name: 'badge-form.yaml' })
            .getByRole('button', { name: /copy/i })
            .focus()
          await page.keyboard.press('Tab')
          await expect(fileCode).toBeFocused()
          await page.keyboard.press('ArrowRight')
          await page.keyboard.press('ArrowRight')
          await page.keyboard.press('ArrowRight')
          await expect.poll(() => fileCode.evaluate((pre) => pre.scrollLeft)).toBeGreaterThan(0)
          const scan = await new AxeBuilder({ page })
            .withRules(['scrollable-region-focusable'])
            .analyze()
          expect(scan.violations.map((violation) => violation.id)).toEqual([])
        })

        await test.step('APP-PAGES-CONTENT-070: a code block that scrolls shows a fade at its trailing edge, and a block that fits gets no fade, tab stop or region', async () => {
          const shortCode = commandPre(page, 3)
          await expect.poll(() => readEdgeCue(page, 1)).toContain('gradient')
          expect(await readEdgeCue(page, 3)).toBe('none')
          await expect(shortCode).not.toHaveAttribute('tabindex', /.*/)
          await expect(shortCode).not.toHaveAttribute('role', /.*/)
          await page.setViewportSize({ width: 1600, height: 900 })
          await expect.poll(() => readEdgeCue(page, 1)).toBe('none')
          await expect(commandPre(page, 1)).not.toHaveAttribute('tabindex', /.*/)
        })
      }

      await test.step('APP-PAGES-CONTENT-071: the sign of a diff line sits inset from the frame edge and ends before the code it marks', async () => {
        await startServerWithSchema(CHANGELOG_DIFF_APP, { freshDatabase: true })
        await page.goto('/changelog')
        await expectDiffSignInset(page)
      })
    }
  )
})
