/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, createTempConfigFile, cleanupTempConfigFile } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the code-block colours
 *
 * Source: docs/user-stories/as-developer/theming/theme-aware-components.md
 *
 * Code blocks draw shadcn/ui's default colours — the ones its own Code Block
 * uses: `github-light` in the light colour scheme and `github-dark` in the dark
 * one, following the visitor's scheme. Every token, comments included, reaches
 * 4.5:1 on the block's own ground in both schemes.
 *
 * `design.codeBlock` (`theme`, `darkTheme`) is a removed key: an app that declares it is REFUSED,
 * with a message naming what to do (ADR-039). So:
 *
 *   - `-001` … `-008` and `-012` … `-014` pin the default pair: which theme
 *     paints each scheme, both CSS compile paths, no inline style, the chrome,
 *     and the contrast floors;
 *   - `-009` … `-011` pin the refusal as an author meets it — `nord`, a
 *     `darkTheme` alone, and `github-dark`, the "dark everywhere"
 *     spelling: `validate` and `start` refuse the config and say the key
 *     has been removed, and the same config without it is accepted;
 *   - `-015` and `-016` pin the default colours on the three surfaces that
 *     draw code: a `code` component, a markdown fence and a code block in an
 *     ai-chat answer.
 *
 * Notes on test bodies:
 *   - Specs run under Node/undici (no `Bun.*` in spec bodies).
 *   - The native-free path is exercised by toggling SOVRIUM_FORCE_NATIVE_FREE_CSS
 *     for the server under test (the same env knob used by the binary build).
 *   - Colour is read from `getComputedStyle` through a 1x1 canvas, so the
 *     reading is agnostic to `oklch()`, `rgb()` or hex. The scheme reaches the
 *     page through the no-FOUC boot script, which runs only when the design
 *     declares `colorScheme`; every scheme-dependent test asserts the `.dark`
 *     class first, so it can never pass on a page that never left light.
 */

/**
 * Resolve an element's computed `background-color` to its mean RGB channel value
 * (0–255) via a 1×1 canvas fill. Low ≈ dark chrome, high ≈ light chrome.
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
 * The paint of one block: the chrome it sits on, the ink it passes down, and
 * the ink of every non-blank token span inside it — each an `[r, g, b]` triple.
 *
 * Ink is read from the SPANS rather than from the stylesheet on purpose: what
 * is measured is a cascade outcome, and a rule present in `/assets/output.css`
 * proves nothing about which rule won. Whitespace-only spans are dropped: they
 * paint nothing, so they must not decide a contrast floor.
 */
async function codeBlockPaint(locator: Locator): Promise<{
  readonly background: readonly number[]
  readonly inherited: readonly number[]
  readonly ink: readonly (readonly number[])[]
}> {
  return locator.evaluate((pre) => {
    // Declared inside the evaluate body because it RUNS IN THE BROWSER — the
    // callback is serialised across the bridge, so a helper hoisted to module
    // scope would not exist at the other end.
    // eslint-disable-next-line unicorn/consistent-function-scoping -- runs in the page; hoisting it out of the serialised callback would make it unreachable at runtime
    function toRgb(value: string): readonly number[] {
      const canvas = document.createElement('canvas')
      canvas.width = 1
      canvas.height = 1
      const ctx = canvas.getContext('2d')!
      ctx.fillStyle = '#7f7f7f'
      ctx.fillStyle = value
      ctx.fillRect(0, 0, 1, 1)
      const data = ctx.getImageData(0, 0, 1, 1).data
      return [data[0] ?? 0, data[1] ?? 0, data[2] ?? 0]
    }
    const element = pre as HTMLElement
    const spans = [...element.querySelectorAll('code span')].filter(
      (span) => (span.textContent ?? '').trim().length > 0
    )
    return {
      background: toRgb(getComputedStyle(element).backgroundColor),
      inherited: toRgb(getComputedStyle(element).color),
      ink: spans.map((span) => toRgb(getComputedStyle(span).color)),
    }
  })
}

/**
 * The distinct ink values the THEME owns — every token colour that is not simply
 * the chrome's inherited foreground, sorted so two renders compare as sets.
 */
const themedInk = (paint: {
  readonly inherited: readonly number[]
  readonly ink: readonly (readonly number[])[]
}): readonly string[] =>
  [
    ...new Set(
      paint.ink.filter((ink) => ink.join() !== paint.inherited.join()).map((ink) => ink.join(','))
    ),
  ].sort()

/** The sRGB transfer function, per WCAG 2.1 — one 0-255 channel to linear light. */
const linearChannel = (raw: number): number => {
  const c = raw / 255
  return c <= 0.040_45 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

/** WCAG 2.1 relative luminance of an `[r, g, b]` triple in sRGB. */
const relativeLuminance = (rgb: readonly number[]): number =>
  0.2126 * linearChannel(rgb[0] ?? 0) +
  0.7152 * linearChannel(rgb[1] ?? 0) +
  0.0722 * linearChannel(rgb[2] ?? 0)

/** WCAG 2.1 contrast ratio between two `[r, g, b]` triples, 1:1 .. 21:1. */
const contrastRatio = (a: readonly number[], b: readonly number[]): number => {
  const la = relativeLuminance(a)
  const lb = relativeLuminance(b)
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

/** The lowest contrast any token of a paint reaches on its own ground. */
const worstContrast = (paint: {
  readonly background: readonly number[]
  readonly ink: readonly (readonly number[])[]
}): number => Math.min(...paint.ink.map((ink) => contrastRatio(ink, paint.background)))

/** A design that follows the visitor's scheme and names no code-block theme. */
const DEFAULT_DESIGN = {
  colorScheme: 'system',
  colors: { primary: '#3b82f6' },
} as const

/** The same design naming a theme the defaults do not use — refused. */
const NAMED_NORD = { ...DEFAULT_DESIGN, codeBlock: { theme: 'nord' } } as const

/** The same design naming a dark counterpart alone — refused. */
const NAMED_DARK_ONLY = { ...DEFAULT_DESIGN, codeBlock: { darkTheme: 'dracula' } } as const

/** The same design naming `github-dark`, for a "dark everywhere" block — refused. */
const NAMED_GITHUB_DARK = { ...DEFAULT_DESIGN, codeBlock: { theme: 'github-dark' } } as const

/**
 * A markdown page carrying ONE TypeScript fence, under the `design` given.
 * Four token classes — keyword, identifier, type, template string — so a
 * palette has room to show.
 */
const codeBlockApp = (design: Record<string, unknown>) =>
  ({
    name: 'code-block-scheme-app',
    design,
    pages: [
      {
        id: '1',
        name: 'docs',
        path: '/docs',
        components: [],
        markdown: {
          content:
            '# Docs\n\n```typescript\nexport const greet = (name: string): string => `Hi ${name}`\n```\n',
          layout: 'prose',
        },
      },
    ],
  }) as const

/** Opens `/docs` in one scheme, proves the scheme took, and reads the fence's paint. */
async function readFenceIn(page: Page, scheme: 'light' | 'dark') {
  await page.emulateMedia({ colorScheme: scheme })
  await page.goto('/docs')
  if (scheme === 'dark') await expect(page.locator('html')).toHaveClass(/dark/)
  else await expect(page.locator('html')).not.toHaveClass(/dark/)
  const pre = page.locator('pre.shiki').first()
  await expect(pre).toBeVisible()
  return codeBlockPaint(pre)
}

/** A TypeScript fence and a YAML fence, each opening with a comment. */
const COMMENTED_FENCES =
  '# Install\n\n```typescript\n// Greet a reader by name\nexport const greet = (name: string): string => `Hi ${name}`\nconst seats = 42\n```\n\n```yaml\n# the app name and its version\nname: crm\nversion: 1\n```\n'

/** An install guide whose two fences open with a comment, under the default design. */
const commentedCodeApp = () =>
  ({
    name: 'code-block-commented-app',
    design: DEFAULT_DESIGN,
    pages: [
      {
        id: '1',
        name: 'install',
        path: '/install',
        components: [],
        markdown: { content: COMMENTED_FENCES, layout: 'prose' },
      },
    ],
  }) as const

/** The lowest contrast any token reaches on its block, over both fences of the guide. */
async function worstTokenContrast(page: Page): Promise<{
  readonly worst: number
  readonly tokens: number
}> {
  const fences = page.locator('pre.shiki')
  await expect(fences).toHaveCount(2)
  const paints = [await codeBlockPaint(fences.nth(0)), await codeBlockPaint(fences.nth(1))]
  const ratios = paints.flatMap((paint) =>
    paint.ink.map((ink) => contrastRatio(ink, paint.background))
  )
  return { worst: Math.min(...ratios), tokens: ratios.length }
}

/**
 * One app with the three surfaces that draw code — a `code` component, a
 * markdown fence and an ai-chat answer — under the `design` given.
 */
const threeSurfacesApp = (design: Record<string, unknown>) =>
  ({
    name: 'atelier-verdier-docs',
    design,
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    agents: [
      {
        name: 'bookkeeper',
        role: 'member',
        systemPrompt: 'You answer questions about the invoices of Atelier Verdier.',
      },
    ],
    pages: [
      {
        id: '1',
        name: 'component',
        path: '/component',
        components: [
          {
            type: 'code',
            props: { language: 'typescript' },
            content: 'export const dueDate = (issued: Date): Date => addDays(issued, 30)',
          },
        ],
      },
      {
        id: '2',
        name: 'guide',
        path: '/guide',
        components: [],
        markdown: {
          content:
            '# Due dates\n\n```typescript\nexport const dueDate = (issued: Date): Date => addDays(issued, 30)\n```\n',
          layout: 'prose',
        },
      },
      {
        id: '3',
        name: 'assistant',
        path: '/assistant',
        meta: {
          lang: 'en-US',
          title: 'Assistant',
          description: 'Ask the bookkeeper about an invoice',
        },
        components: [
          { type: 'ai-chat', agent: 'bookkeeper', placeholder: 'Ask about an invoice…' },
        ],
      },
    ],
  }) as const

const CLAIRE = {
  email: 'claire.martin@atelier-verdier.example',
  password: 'Facture2026!',
  name: 'Claire Martin',
} as const

/** The helper the bookkeeper answers with, as a TypeScript fence. */
const DUE_DATE_ANSWER =
  'Here is the helper:\n\n```ts\nexport const dueDate = (issued: Date): Date => addDays(issued, 30)\n```\n'

/** Asks the chat for the helper and hands back the answer's code surface once it is done. */
async function answerCodeSurface(page: Page): Promise<Locator> {
  await page.goto('/assistant')
  await waitForIslandReady(page, '[data-island="ai-chat"]')
  const chat = page.locator('[data-component="ai-chat"]')
  const input = chat.locator('[data-testid="chat-input"]')
  await input.fill('How is the due date of an invoice computed?')
  await input.press('Enter')
  const answer = chat
    .locator('[data-testid="chat-messages"] [data-slot="message"][data-message-role="assistant"]')
    .last()
  await expect(answer).not.toHaveAttribute('data-streaming', 'true')
  const content = answer.locator('[data-slot="code-block-content"]').first()
  await expect(content.locator('span[class*="tok-"]').first()).toBeVisible()
  return content
}

/** Writes a config to a temporary file, runs `sovrium validate` on it, and removes the file. */
const validateConfig = async (app: unknown) => {
  const configPath = await createTempConfigFile(JSON.stringify(app), 'json')
  try {
    return await captureCliCommand('validate', [configPath])
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

/**
 * The criterion `-009` and `-010` share: `sovrium validate` refuses the docs app
 * naming `design.codeBlock`, saying the key has been removed and naming the
 * default pair, while the same app without it is valid. The `expect` prefix is
 * load-bearing: the progress gate reads a caller with no literal `expect…(`
 * call as asserting nothing.
 */
const expectCodeBlockKeyRefused = async (named: Record<string, unknown>): Promise<void> => {
  const control = await validateConfig(codeBlockApp(DEFAULT_DESIGN))
  expect(control.exitCode, `the control is refused:\n${control.stderr}`).toBe(0)

  const result = await validateConfig(codeBlockApp(named))
  const output = `${result.stdout}\n${result.stderr}`
  expect(result.exitCode, 'a config naming design.codeBlock was accepted').not.toBe(0)
  expect(output).toContain('`design.codeBlock` has been removed')
  expect(output).toContain('`github-light`')
  expect(output).toContain('`github-dark`')
  expect(output).not.toContain('is deprecated since 0.40')
}

test.describe('US-THEMING-THEME-AWARE-COMPONENTS-004: Code Block Theme Token', () => {
  // ── The default pair (@spec) ─────────────────────────────────────────────────

  test(
    'APP-THEME-CODEBLOCK-001: with no design.codeBlock, a markdown fence is highlighted with github-light in the light scheme',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an app following the visitor's scheme, naming no code-block theme
      await startServerWithSchema(codeBlockApp(DEFAULT_DESIGN))

      // WHEN: a reader whose system is light opens the page
      await page.emulateMedia({ colorScheme: 'light' })
      await page.goto('/docs')
      await expect(page.locator('html')).not.toHaveClass(/dark/)

      // THEN: the fence is highlighted by the default pair, its light half first
      const pre = page.locator('pre.shiki').first()
      await expect(pre).toBeVisible()
      await expect(pre).toHaveClass(/\bgithub-light\b/)
      await expect(pre.locator('code')).toContainText('export const greet')

      // AND: its tokens are coloured by class
      await expect(pre.locator('code span[class*="tok-"]').first()).toBeVisible()
    }
  )

  test(
    'APP-THEME-CODEBLOCK-002: with no design.codeBlock, the same fence repaints with github-dark in the dark scheme',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the same app, read in each scheme
      await startServerWithSchema(codeBlockApp(DEFAULT_DESIGN))
      const light = await readFenceIn(page, 'light')

      // WHEN: a reader whose system is dark opens the page
      const dark = await readFenceIn(page, 'dark')

      // THEN: the fence names the dark half of the pair
      await expect(page.locator('pre.shiki').first()).toHaveClass(/\bgithub-dark\b/)

      // AND: it is the dark THEME painting, not a darker chrome under the same
      // ink — the palette the theme owns differs between the schemes
      expect(themedInk(dark).length, 'the dark scheme painted no palette').toBeGreaterThan(0)
      expect(themedInk(dark), 'the dark scheme repainted nothing').not.toEqual(themedInk(light))
    }
  )

  test(
    'APP-THEME-CODEBLOCK-003: the native PostCSS compile path emits both halves of the default pair',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the default app compiled through the native PostCSS path
      await startServerWithSchema(codeBlockApp(DEFAULT_DESIGN), {
        env: { SOVRIUM_FORCE_NATIVE_FREE_CSS: '0' },
      })

      // WHEN: the page renders and its stylesheet compiles
      await page.goto('/docs')
      await expect(page.locator('pre.shiki code span[class*="tok-"]').first()).toBeVisible()

      // THEN: the stylesheet carries the light half's theme hook and the dark
      // arm's token rules (`.tok-dark-XXXXXX`, scoped to the dark scheme)
      const css = await (await page.request.get('/assets/output.css')).text()
      expect(css).toContain('.shiki')
      expect(css).toContain('github-light')
      expect(css).toContain('.tok-dark-')
    }
  )

  test(
    'APP-THEME-CODEBLOCK-004: the native-free binary compile path emits both halves of the default pair',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the default app compiled through the native-free path the binary uses
      await startServerWithSchema(codeBlockApp(DEFAULT_DESIGN), {
        env: { SOVRIUM_FORCE_NATIVE_FREE_CSS: '1' },
      })

      // WHEN: the page renders and its stylesheet compiles
      await page.goto('/docs')
      await expect(page.locator('pre.shiki code span[class*="tok-"]').first()).toBeVisible()

      // THEN: parity with the native path
      const css = await (await page.request.get('/assets/output.css')).text()
      expect(css).toContain('.shiki')
      expect(css).toContain('github-light')
      expect(css).toContain('.tok-dark-')
    }
  )

  test(
    'APP-THEME-CODEBLOCK-005: highlighted code uses class coloring (no inline `style`), so it survives `sanitizeRichTextHTML`',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the default app and its fence
      await startServerWithSchema(codeBlockApp(DEFAULT_DESIGN))

      // WHEN: the page renders (its HTML has passed through the canonical sanitizer)
      await page.goto('/docs')
      const article = page.locator('[data-component="markdown"], article')
      await expect(article).toBeVisible()

      // THEN: class-bearing token spans are retained, and nothing in the block
      // carries an inline style
      await expect(article.locator('pre code span[class]').first()).toBeVisible()
      await expect(article.locator('pre code [style], pre[style], pre code[style]')).toHaveCount(0)
    }
  )

  test(
    'APP-THEME-CODEBLOCK-006: in the dark scheme the code block sits on a dark chrome',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the default app, read by a reader whose system is dark
      await startServerWithSchema(codeBlockApp(DEFAULT_DESIGN))
      await page.emulateMedia({ colorScheme: 'dark' })

      // WHEN: the fence renders
      await page.goto('/docs')
      await expect(page.locator('html')).toHaveClass(/dark/)
      const pre = page.locator('pre.shiki').first()
      await expect(pre).toBeVisible()

      // THEN: the chrome is near-black, the ground github-dark's light ink needs
      expect(
        await meanBackgroundChannel(pre),
        'the dark-scheme code-block chrome must be dark'
      ).toBeLessThan(100)
    }
  )

  test(
    'APP-THEME-CODEBLOCK-007: in the light scheme the code block sits on a light chrome',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the default app, read by a reader whose system is light
      await startServerWithSchema(codeBlockApp(DEFAULT_DESIGN))
      await page.emulateMedia({ colorScheme: 'light' })

      // WHEN: the fence renders
      await page.goto('/docs')
      await expect(page.locator('html')).not.toHaveClass(/dark/)
      const pre = page.locator('pre.shiki').first()
      await expect(pre).toBeVisible()

      // THEN: the chrome is light — no near-black slab on a light page
      expect(
        await meanBackgroundChannel(pre),
        'the light-scheme code-block chrome must be light'
      ).toBeGreaterThan(180)
    }
  )

  test(
    'APP-THEME-CODEBLOCK-008: in the dark scheme every token of the fence reaches 4.5:1 on its chrome',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the default app
      await startServerWithSchema(codeBlockApp(DEFAULT_DESIGN))

      // WHEN: the fence is read in the dark scheme
      const dark = await readFenceIn(page, 'dark')

      // THEN: every token span — not a sampled one — clears the floor
      expect(dark.ink.length, 'the block rendered no token spans').toBeGreaterThan(0)
      expect(
        worstContrast(dark),
        'a token span is painted below the 4.5:1 floor in the dark scheme'
      ).toBeGreaterThanOrEqual(4.5)
    }
  )

  // ── A named theme is refused (@spec) ─────────────────────────────────────
  //
  // Each compares the refused config against the SAME config with no
  // `design.codeBlock`, which must be accepted: the refusal is about the key,
  // not about anything else in the app.

  test(
    'APP-THEME-CODEBLOCK-009: a config naming `design.codeBlock.theme: nord` is refused by `sovrium validate`, which says the key has been removed and names the default pair',
    { tag: ['@spec', '@domain:theming'] },
    async () => {
      // GIVEN: the default docs app, which validates, as the control
      // WHEN: the same app names `nord` under `design.codeBlock.theme`
      // THEN: validate refuses it, saying the key has been removed and that
      // code blocks use github-light and github-dark
      await expectCodeBlockKeyRefused(NAMED_NORD)
    }
  )

  test(
    'APP-THEME-CODEBLOCK-010: a config naming `design.codeBlock.darkTheme` alone is refused the same way',
    { tag: ['@spec', '@domain:theming'] },
    async () => {
      // GIVEN: the default docs app, which validates, as the control
      // WHEN: the same app names `darkTheme: dracula` and nothing else
      // THEN: validate refuses it with the same removal message
      await expectCodeBlockKeyRefused(NAMED_DARK_ONLY)
    }
  )

  test(
    'APP-THEME-CODEBLOCK-011: the server refuses to start on a config naming `design.codeBlock.theme: github-dark`, and starts on the same config without it',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a design naming github-dark, which asks for a near-black block on every page, light
      // ones included
      // WHEN: the app is started
      // THEN: it is refused, the message saying the key has been removed
      await expect(startServerWithSchema(codeBlockApp(NAMED_GITHUB_DARK) as never)).rejects.toThrow(
        /design\.codeBlock` has been removed/
      )

      // AND: without the key it boots, and a light-scheme reader gets a light block
      await startServerWithSchema(codeBlockApp(DEFAULT_DESIGN))
      await page.emulateMedia({ colorScheme: 'light' })
      await page.goto('/docs')
      await expect(page.locator('html')).not.toHaveClass(/dark/)
      const pre = page.locator('pre.shiki').first()
      await expect(pre).toBeVisible()
      expect(await meanBackgroundChannel(pre)).toBeGreaterThan(180)
    }
  )

  // ── @regression test ───────────────────────────────────────────────────────
  //
  // About nine boots, grouped by config so each one serves every step that
  // reads it: the default docs app (-001 … -008, -014), the two CSS compile
  // paths (-003, -004), the refused `design.codeBlock` (-011), the commented
  // install guide on the default design (-012, -013, and -024's no-key half),
  // the three surfaces on the default design (-015, -016), the install guide
  // colouring its code from the design (-017, -018, and -024's control, which
  // is -017's own role-class check), and the three surfaces on that design
  // (-019). The `design.code.tokens` refusals (-020 … -023) run `validate` and
  // boot nothing.

  test(
    'APP-THEME-CODEBLOCK-REGRESSION: code blocks draw the default light/dark pair on both CSS paths, legibly, and a config naming design.codeBlock is refused',
    { tag: ['@regression', '@domain:theming'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, ai }) => {
      test.setTimeout(360_000)

      await test.step('APP-THEME-CODEBLOCK-001: no design.codeBlock — github-light in the light scheme', async () => {
        await startServerWithSchema(codeBlockApp(DEFAULT_DESIGN))
        await page.emulateMedia({ colorScheme: 'light' })
        await page.goto('/docs')
        await expect(page.locator('html')).not.toHaveClass(/dark/)
        const pre = page.locator('pre.shiki').first()
        await expect(pre).toHaveClass(/\bgithub-light\b/)
        await expect(pre.locator('code span[class*="tok-"]').first()).toBeVisible()
      })

      await test.step('APP-THEME-CODEBLOCK-002: github-dark repaints the fence in the dark scheme', async () => {
        const light = await readFenceIn(page, 'light')
        const dark = await readFenceIn(page, 'dark')
        await expect(page.locator('pre.shiki').first()).toHaveClass(/\bgithub-dark\b/)
        expect(themedInk(dark).length).toBeGreaterThan(0)
        expect(themedInk(dark)).not.toEqual(themedInk(light))
      })

      await test.step('APP-THEME-CODEBLOCK-005: no inline style in the block', async () => {
        await expect(page.locator('pre code [style], pre[style], pre code[style]')).toHaveCount(0)
      })

      await test.step('APP-THEME-CODEBLOCK-006: dark chrome in the dark scheme', async () => {
        await page.emulateMedia({ colorScheme: 'dark' })
        await page.goto('/docs')
        await expect(page.locator('html')).toHaveClass(/dark/)
        expect(await meanBackgroundChannel(page.locator('pre.shiki').first())).toBeLessThan(100)
      })

      await test.step('APP-THEME-CODEBLOCK-007: light chrome in the light scheme', async () => {
        await page.emulateMedia({ colorScheme: 'light' })
        await page.goto('/docs')
        await expect(page.locator('html')).not.toHaveClass(/dark/)
        expect(await meanBackgroundChannel(page.locator('pre.shiki').first())).toBeGreaterThan(180)
      })

      await test.step('APP-THEME-CODEBLOCK-008: every token reaches 4.5:1 in the dark scheme', async () => {
        const dark = await readFenceIn(page, 'dark')
        expect(dark.ink.length).toBeGreaterThan(0)
        expect(worstContrast(dark)).toBeGreaterThanOrEqual(4.5)
      })

      await test.step('APP-THEME-CODEBLOCK-014: line parts keep the dark palette legible with no inline style', async () => {
        await startServerWithSchema(codeBlockApp(DEFAULT_DESIGN), { reuseIfSame: true })
        await page.emulateMedia({ colorScheme: 'dark' })
        await page.goto('/docs')
        await expect(page.locator('html')).toHaveClass(/dark/)
        const content = page.locator('[data-slot="code-block-content"]').first()
        await expect(
          content.locator('[data-slot="code-block-line-content"] span[class*="tok-"]').first()
        ).toBeVisible()
        expect(worstContrast(await codeBlockPaint(content))).toBeGreaterThanOrEqual(4.5)
        await expect(page.locator('[data-slot="code-block"] [style]')).toHaveCount(0)
      })

      await test.step('APP-THEME-CODEBLOCK-003: the native PostCSS path emits both halves', async () => {
        await startServerWithSchema(codeBlockApp(DEFAULT_DESIGN), {
          env: { SOVRIUM_FORCE_NATIVE_FREE_CSS: '0' },
        })
        await page.goto('/docs')
        const css = await (await page.request.get('/assets/output.css')).text()
        expect(css).toContain('github-light')
        expect(css).toContain('.tok-dark-')
      })

      await test.step('APP-THEME-CODEBLOCK-004: the native-free path emits both halves', async () => {
        await startServerWithSchema(codeBlockApp(DEFAULT_DESIGN), {
          env: { SOVRIUM_FORCE_NATIVE_FREE_CSS: '1' },
        })
        await page.goto('/docs')
        const css = await (await page.request.get('/assets/output.css')).text()
        expect(css).toContain('github-light')
        expect(css).toContain('.tok-dark-')
      })

      // ── Story: APP-THEME-CODEBLOCK-REGRESSION-2 ──
      {
        // Page state outlives a story: start this one from the default viewport, media and routes.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        await test.step('APP-THEME-CODEBLOCK-REGRESSION-2: an author who still names a code-block theme is told the key has been removed — APP-THEME-CODEBLOCK-009: nord is refused by validate', async () => {
          await expectCodeBlockKeyRefused(NAMED_NORD)
        })

        await test.step('APP-THEME-CODEBLOCK-010: a darkTheme alone is refused the same way', async () => {
          await expectCodeBlockKeyRefused(NAMED_DARK_ONLY)
        })

        await test.step('APP-THEME-CODEBLOCK-011: the server refuses to start on github-dark', async () => {
          await expect(
            startServerWithSchema(codeBlockApp(NAMED_GITHUB_DARK) as never)
          ).rejects.toThrow(/design\.codeBlock` has been removed/)
        })
      }

      // ── Story: APP-THEME-CODEBLOCK-REGRESSION-3 ──
      {
        // Page state outlives a story: start this one from the default viewport, media and routes.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        await test.step('APP-THEME-CODEBLOCK-REGRESSION-3: a reader reads every token of a commented install guide, in the dark and the light scheme — APP-THEME-CODEBLOCK-012: comments reach 4.5:1 in the dark scheme', async () => {
          await startServerWithSchema(commentedCodeApp(), { freshDatabase: true })
          await page.emulateMedia({ colorScheme: 'dark' })
          await page.goto('/install')
          await expect(page.locator('html')).toHaveClass(/dark/)
          expect((await worstTokenContrast(page)).worst).toBeGreaterThanOrEqual(4.5)
        })

        await test.step('APP-THEME-CODEBLOCK-013: every token reaches 4.5:1 in the light scheme', async () => {
          await page.emulateMedia({ colorScheme: 'light' })
          await page.goto('/install')
          await expect(page.locator('html')).not.toHaveClass(/dark/)
          expect((await worstTokenContrast(page)).worst).toBeGreaterThanOrEqual(4.5)
        })

        await test.step('APP-THEME-CODEBLOCK-024: with no design.code, no role class, no role rule, and the default comment colour', async () => {
          const roleClass = new RegExp(`\\btok-(?:${CODE_TOKEN_ROLES.join('|')})\\b`)
          const guide = await readGuideIn(page, 'light')
          const spans = [...guide.typescript, ...guide.yaml]
          expect(spans.length).toBeGreaterThan(10)
          expect(spans.filter((span) => roleClass.test(span.classes))).toEqual([])
          const css = await (await page.request.get('/assets/output.css')).text()
          expect(css).not.toMatch(
            /\.tok-(?:comment|keyword|string|constant|function|tag|variable)\b/
          )
          expect(spanOf(guide.yaml, '# the app name and its version').rgb).toEqual([89, 99, 110])
        })
      }

      await test.step('APP-THEME-CODEBLOCK-015: a code component and a markdown fence draw the default pair', async () => {
        await startServerWithSchema(threeSurfacesApp(DEFAULT_DESIGN))
        for (const path of ['/component', '/guide']) {
          await page.emulateMedia({ colorScheme: 'light' })
          await page.goto(path)
          const pre = page.locator('pre.shiki').first()
          await expect(pre).toHaveClass(/\bgithub-light\b/)
          expect(await meanBackgroundChannel(pre)).toBeGreaterThan(180)
        }
      })

      await test.step('APP-THEME-CODEBLOCK-016: an ai-chat answer draws the default pair, legibly, in both schemes', async () => {
        await createAuthenticatedUser(CLAIRE)
        await ai.seedStreamResponse('due date', [DUE_DATE_ANSWER])
        await page.emulateMedia({ colorScheme: 'light' })
        const light = await codeBlockPaint(await answerCodeSurface(page))
        expect(worstContrast(light)).toBeGreaterThanOrEqual(4.5)
        await ai.seedStreamResponse('due date', [DUE_DATE_ANSWER])
        await page.emulateMedia({ colorScheme: 'dark' })
        const dark = await codeBlockPaint(await answerCodeSurface(page))
        expect(worstContrast(dark)).toBeGreaterThanOrEqual(4.5)
      })

      await test.step('APP-THEME-CODEBLOCK-017: design.code.tokens paints each declared role in its token, in both schemes, with its role class', async () => {
        await startServerWithSchema(installGuideApp(TOKENS_DESIGN))
        const light = await readGuideIn(page, 'light')
        const comment = spanOf(light.yaml, '# the app name and its version')
        expect(comment.classes).toMatch(/\btok-comment\b/)
        expect(comment.rgb).toEqual(RGB.lichen.light)
        const key = spanOf(light.yaml, 'name')
        expect(key.classes).toMatch(/\btok-tag\b/)
        expect(key.rgb).toEqual(RGB.iris.light)
        const value = spanOf(light.yaml, 'crm')
        expect(value.classes).toMatch(/\btok-string\b/)
        expect(value.rgb).toEqual(RGB.forest.light)
        // The keyword's role class is also -024's control: the same guide WITH the key names its roles.
        const keyword = spanOf(light.typescript, 'export')
        expect(keyword.classes).toMatch(/\btok-keyword\b/)
        expect(keyword.rgb).toEqual(RGB.clay.light)
        expect(spanOf(light.typescript, '// Greet a reader by name').rgb).toEqual(RGB.lichen.light)
        const dark = await readGuideIn(page, 'dark')
        expect(spanOf(dark.yaml, '# the app name and its version').rgb).toEqual(RGB.lichen.dark)
        expect(spanOf(dark.yaml, 'name').rgb).toEqual(RGB.iris.dark)
        expect(spanOf(dark.yaml, 'crm').rgb).toEqual(RGB.forest.dark)
        expect(spanOf(dark.typescript, 'export').rgb).toEqual(RGB.clay.dark)
        await expect(page.locator('pre.shiki [style], pre.shiki[style]')).toHaveCount(0)
      })

      await test.step('APP-THEME-CODEBLOCK-018: a role left out keeps the default pair colour, and still carries its role class', async () => {
        const light = await readGuideIn(page, 'light')
        const name = spanOf(light.typescript, 'greet')
        expect(name.classes).toMatch(/\btok-function\b/)
        expect(name.rgb).toEqual([111, 66, 193])
        const version = spanOf(light.yaml, '1')
        expect(version.classes).toMatch(/\btok-constant\b/)
        expect(version.rgb).toEqual([0, 92, 197])
        const dark = await readGuideIn(page, 'dark')
        expect(spanOf(dark.typescript, 'greet').rgb).toEqual([179, 146, 240])
        expect(spanOf(dark.yaml, '1').rgb).toEqual([121, 184, 255])
      })

      await test.step('APP-THEME-CODEBLOCK-019: a code component and an ai-chat answer paint the declared roles like a markdown fence', async () => {
        await startServerWithSchema(threeSurfacesApp(TOKENS_DESIGN), { freshDatabase: true })
        await page.emulateMedia({ colorScheme: 'light' })
        for (const path of ['/component', '/guide']) {
          await page.goto(path)
          await expect(page.locator('html')).not.toHaveClass(/dark/)
          const keyword = spanOf(await paintedSpans(page.locator('pre.shiki').first()), 'export')
          expect(keyword.classes, `${path} names no keyword role`).toMatch(/\btok-keyword\b/)
          expect(keyword.rgb, `${path} paints the keyword off-brand`).toEqual(RGB.clay.light)
        }
        await page.emulateMedia({ colorScheme: 'dark' })
        await page.goto('/component')
        await expect(page.locator('html')).toHaveClass(/dark/)
        expect(spanOf(await paintedSpans(page.locator('pre.shiki').first()), 'export').rgb).toEqual(
          RGB.clay.dark
        )
        await createAuthenticatedUser(CLAIRE)
        await ai.seedStreamResponse('due date', [DUE_DATE_ANSWER])
        await page.emulateMedia({ colorScheme: 'light' })
        const answered = spanOf(await paintedSpans(await answerCodeSurface(page)), 'export')
        expect(answered.classes).toMatch(/\btok-keyword\b/)
        expect(answered.rgb).toEqual(RGB.clay.light)
      })

      await test.step("APP-THEME-CODEBLOCK-025: a code component in a breakpoint's responsive children paints the declared roles", async () => {
        const helper = 'export const dueDate = (issued: Date): Date => addDays(issued, 30)'
        await startServerWithSchema(
          {
            name: 'atelier-verdier-docs',
            design: TOKENS_DESIGN,
            pages: [
              {
                id: '1',
                name: 'due-dates',
                path: '/due-dates',
                components: [
                  {
                    type: 'code',
                    props: { language: 'typescript', 'data-testid': 'helper-inline' },
                    content: helper,
                  },
                  {
                    type: 'container',
                    children: [{ type: 'text', content: 'Open this page on a wider screen.' }],
                    responsive: {
                      md: {
                        children: [
                          {
                            type: 'code',
                            props: { language: 'typescript', 'data-testid': 'helper-wide' },
                            content: helper,
                          },
                        ],
                      },
                    },
                  },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        await page.setViewportSize({ width: 1280, height: 800 })
        await page.emulateMedia({ colorScheme: 'light' })
        await page.goto('/due-dates')
        await expect(page.locator('html')).not.toHaveClass(/dark/)
        const inline = spanOf(await paintedSpans(page.getByTestId('helper-inline')), 'export')
        expect(inline.classes).toMatch(/\btok-keyword\b/)
        expect(inline.rgb).toEqual(RGB.clay.light)
        const wide = page.getByTestId('helper-wide')
        await expect(wide).toBeVisible()
        const wideKeyword = spanOf(await paintedSpans(wide), 'export')
        expect(wideKeyword.classes, 'the breakpoint block names no keyword role').toMatch(
          /\btok-keyword\b/
        )
        expect(wideKeyword.rgb, 'the breakpoint block paints the keyword off-brand').toEqual(
          RGB.clay.light
        )
        await expect(wide).toHaveAttribute('data-code-command', 'true')
        await page.emulateMedia({ colorScheme: 'dark' })
        await page.goto('/due-dates')
        await expect(page.locator('html')).toHaveClass(/dark/)
        expect(spanOf(await paintedSpans(page.getByTestId('helper-wide')), 'export').rgb).toEqual(
          RGB.clay.dark
        )
      })

      await test.step('APP-THEME-CODEBLOCK-020: validate refuses a role under 4.5:1 on the light block', async () => {
        await expectCommentRoleRefused(designWithComment('#7c8a82', '#a8b5ad'), 'light')
      })

      await test.step('APP-THEME-CODEBLOCK-021: validate refuses a role that fails only on the highlighted-line tint', async () => {
        await expectCommentRoleRefused(designWithComment('#62716a', '#a8b5ad'), 'light')
      })

      await test.step('APP-THEME-CODEBLOCK-022: validate refuses a role under 4.5:1 on the dark block, kept or declared', async () => {
        await expectCommentRoleRefused(designWithComment('#4a6b5c', undefined), 'dark')
        await expectCommentRoleRefused(designWithComment('#4a6b5c', '#5b4a8a'), 'dark')
      })

      await test.step('APP-THEME-CODEBLOCK-023: validate refuses an unknown role, a literal colour and an undeclared token', async () => {
        const unknownRole = await validateConfig(
          installGuideApp({ ...TOKENS_DESIGN, code: { tokens: { ...BRAND_TOKENS, key: 'iris' } } })
        )
        const unknownOutput = `${unknownRole.stdout}\n${unknownRole.stderr}`
        expect(unknownRole.exitCode).not.toBe(0)
        expect(unknownOutput).toContain("Unknown property 'key'")
        const accepted = /Accepted here: ([^\n]+)/.exec(unknownOutput)?.[1] ?? ''
        expect(accepted.split(/,\s*/).toSorted()).toEqual([...CODE_TOKEN_ROLES].toSorted())
        const literal = await validateConfig(
          installGuideApp({ ...TOKENS_DESIGN, code: { tokens: { comment: '#4a6b5c' } } })
        )
        expect(literal.exitCode).not.toBe(0)
        expect(`${literal.stdout}\n${literal.stderr}`).toContain('design.code.tokens.comment')
        const undeclared = await validateConfig(
          installGuideApp({ ...TOKENS_DESIGN, code: { tokens: { comment: 'moss' } } })
        )
        expect(undeclared.exitCode).not.toBe(0)
        expect(`${undeclared.stdout}\n${undeclared.stderr}`).toContain('moss')
      })
    }
  )
})

// ============================================================================
// Every token reaches 4.5:1 on the block (APP-THEME-CODEBLOCK-012, -013, -014)
//
// The engine paints these tokens, so it owns their contrast (DEC-254): every
// token reaches 4.5:1 on the block's own ground, comments included, in both
// schemes, on the dark chrome and on the light one.
// ============================================================================

test.describe('US-THEMING-THEME-AWARE-COMPONENTS-004: Code Block Theme Token — every token legible', () => {
  test(
    'APP-THEME-CODEBLOCK-012: in the dark scheme, a comment reaches 4.5:1 on the block like every other token',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an install guide whose two fences open with a comment, on the default design
      await startServerWithSchema(commentedCodeApp())

      // WHEN: the guide is read by a reader whose system is dark
      await page.emulateMedia({ colorScheme: 'dark' })
      await page.goto('/install')
      await expect(page.locator('html')).toHaveClass(/dark/)
      const { worst, tokens } = await worstTokenContrast(page)

      // THEN (control): both fences are highlighted, comments included
      expect(tokens).toBeGreaterThan(10)
      await expect(page.locator('pre.shiki').first()).toContainText('// Greet a reader by name')

      // THEN: no token — the comments included — is below 4.5:1 on its block
      expect(worst, 'the least legible token').toBeGreaterThanOrEqual(4.5)
    }
  )

  test(
    'APP-THEME-CODEBLOCK-013: in the light scheme, every token — comments, keywords, keys — reaches 4.5:1 on the light block',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the same guide on the default design
      await startServerWithSchema(commentedCodeApp())

      // WHEN: the guide is read by a reader whose system is light
      await page.emulateMedia({ colorScheme: 'light' })
      await page.goto('/install')
      await expect(page.locator('html')).not.toHaveClass(/dark/)
      const { worst, tokens } = await worstTokenContrast(page)

      // THEN (control): both fences are highlighted
      expect(tokens).toBeGreaterThan(10)

      // THEN: comments, keywords and keys all reach 4.5:1 on the light block
      expect(worst, 'the least legible token').toBeGreaterThanOrEqual(4.5)
    }
  )

  test(
    'APP-THEME-CODEBLOCK-014: with one line part per source line, the default pair still repaints the tokens legibly in the dark scheme, with no inline style',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the default app, whose fence is drawn on the Code Block anatomy —
      // the tokens live inside line parts
      await startServerWithSchema(codeBlockApp(DEFAULT_DESIGN))

      // WHEN: the page is read in the dark scheme, then the light one
      await page.emulateMedia({ colorScheme: 'dark' })
      await page.goto('/docs')
      await expect(page.locator('html')).toHaveClass(/dark/)
      const content = page.locator('[data-slot="code-block-content"]').first()

      // THEN (control): the tokens really sit inside line parts
      const tokens = content.locator(
        '[data-slot="code-block-line"] [data-slot="code-block-line-content"] span[class*="tok-"]'
      )
      await expect(tokens.first()).toBeVisible()
      const dark = await codeBlockPaint(content)

      // AND: every token reaches 4.5:1 on the dark surface — a line part must
      // not paint its own ground or ink over the class transformer's
      expect(
        worstContrast(dark),
        'a token in a line part is below 4.5:1 in the dark scheme'
      ).toBeGreaterThanOrEqual(4.5)

      // AND: it is the dark THEME painting, not a darker ground under light ink
      await page.emulateMedia({ colorScheme: 'light' })
      await page.goto('/docs')
      await expect(page.locator('html')).not.toHaveClass(/dark/)
      const light = await codeBlockPaint(page.locator('[data-slot="code-block-content"]').first())
      expect(themedInk(dark), 'the line parts paint the same palette in both schemes').not.toEqual(
        themedInk(light)
      )

      // AND: the colouring stays class-based
      await expect(page.locator('[data-slot="code-block"] [style]')).toHaveCount(0)
    }
  )
})

// ============================================================================
// The three surfaces that draw code (APP-THEME-CODEBLOCK-015, -016): a `code`
// component, a markdown fence and a code block in an ai-chat answer all draw
// the default pair.
// ============================================================================

test.describe('US-THEMING-THEME-AWARE-COMPONENTS-004: Code Block Theme Token — every surface draws the default pair', () => {
  test(
    'APP-THEME-CODEBLOCK-015: a `code` component and a markdown fence draw the default pair in both schemes, every token at 4.5:1 or more',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a docs app with a `code` component page and a markdown guide
      const app = threeSurfacesApp(DEFAULT_DESIGN)

      // WHEN: the app boots and a reader whose system is light opens the
      // `code` component page, then the markdown guide
      await startServerWithSchema(app)
      await page.emulateMedia({ colorScheme: 'light' })
      for (const path of ['/component', '/guide']) {
        await page.goto(path)
        await expect(page.locator('html')).not.toHaveClass(/dark/)
        const pre = page.locator('pre.shiki').first()
        await expect(pre).toBeVisible()

        // THEN: the block is highlighted by the default pair
        await expect(pre, `${path} is not drawn by the default pair`).toHaveClass(
          /\bgithub-light\b/
        )

        // AND: it sits on the light chrome, every token at 4.5:1 or more
        expect(
          await meanBackgroundChannel(pre),
          `${path} draws a dark block on a light page`
        ).toBeGreaterThan(180)
        expect(worstContrast(await codeBlockPaint(pre))).toBeGreaterThanOrEqual(4.5)
      }

      // AND: in the dark scheme both repaint with github-dark
      await page.emulateMedia({ colorScheme: 'dark' })
      for (const path of ['/component', '/guide']) {
        await page.goto(path)
        await expect(page.locator('html')).toHaveClass(/dark/)
        const pre = page.locator('pre.shiki').first()
        await expect(pre).toHaveClass(/\bgithub-dark\b/)
        expect(await meanBackgroundChannel(pre)).toBeLessThan(100)
        expect(worstContrast(await codeBlockPaint(pre))).toBeGreaterThanOrEqual(4.5)
      }
    }
  )

  test(
    'APP-THEME-CODEBLOCK-016: a code block in an ai-chat answer draws the default pair, legibly, in both schemes',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, ai }) => {
      // GIVEN: the same docs app, and a bookkeeper whose answer carries a
      // TypeScript helper
      await startServerWithSchema(threeSurfacesApp(DEFAULT_DESIGN))
      await createAuthenticatedUser(CLAIRE)
      await ai.seedStreamResponse('due date', [DUE_DATE_ANSWER])

      // WHEN: she asks in the light scheme
      await page.emulateMedia({ colorScheme: 'light' })
      const lightSurface = await answerCodeSurface(page)
      await expect(page.locator('html')).not.toHaveClass(/dark/)
      const light = await codeBlockPaint(lightSurface)

      // THEN: the answer's block sits on a light ground, every token at 4.5:1
      // or more — not github-light ink on a dark chrome
      expect(light.ink.length, 'the answer rendered no token spans').toBeGreaterThan(0)
      expect(
        await meanBackgroundChannel(lightSurface),
        'the answer draws a dark block on a light page'
      ).toBeGreaterThan(180)
      expect(
        worstContrast(light),
        'a token of the answer is below 4.5:1 in the light scheme'
      ).toBeGreaterThanOrEqual(4.5)

      // WHEN: she asks again in the dark scheme
      await ai.seedStreamResponse('due date', [DUE_DATE_ANSWER])
      await page.emulateMedia({ colorScheme: 'dark' })
      const darkSurface = await answerCodeSurface(page)
      await expect(page.locator('html')).toHaveClass(/dark/)
      const dark = await codeBlockPaint(darkSurface)

      // THEN: the block repaints on a dark ground, still legible
      expect(await meanBackgroundChannel(darkSurface)).toBeLessThan(100)
      expect(
        worstContrast(dark),
        'a token of the answer is below 4.5:1 in the dark scheme'
      ).toBeGreaterThanOrEqual(4.5)
      expect(themedInk(dark), 'the answer paints one palette in both schemes').not.toEqual(
        themedInk(light)
      )
    }
  )
})

// ============================================================================
// The code's colours, from the design (APP-THEME-CODEBLOCK-017 … -024)
//
// `design.code.tokens` maps a token ROLE — one of the default light theme's
// colour slots: comment, keyword, string, constant, function, tag, variable —
// to the NAME of a colour token the design declares. The role paints in that
// token's light value, and in its `darkColors` value in the dark scheme. The
// 4.5:1 floor holds for every declared role, on the bare block and on the tint
// of an added or highlighted line, in both schemes: a role under it is REFUSED
// at validate, never clamped (DEC-1140).
//
// The palette below is measured against the default light block (`muted`,
// #F5F5F5), its 5 % ink tint (#E9E9E9), the dark chrome (#0D0D0D) and its tint
// (#181818); every value is at least 4.8:1 on the ground it is drawn on:
//
//   lichen #4a6b5c 5.43 / 4.87   dark #a8b5ad 9.14 / 8.35
//   clay   #9a3b1f 6.38 / 5.73   dark #f0a487 9.59 / 8.76
//   forest #2f6b4f 5.77 / 5.18   dark #86c9a5 10.1 / 9.23
//   iris   #5b4a8a 6.90 / 6.20   dark #b7a6e6 8.89 / 8.13
// ============================================================================

/** The seven roles `design.code.tokens` accepts — the default light theme's colour slots. */
const CODE_TOKEN_ROLES = [
  'comment',
  'keyword',
  'string',
  'constant',
  'function',
  'tag',
  'variable',
] as const

/** The palette of a docs site whose brand colours its code; every value legible on the block. */
const BRAND_COLORS = {
  primary: '#3b82f6',
  clay: '#9a3b1f',
  forest: '#2f6b4f',
  lichen: '#4a6b5c',
  iris: '#5b4a8a',
} as const

const BRAND_DARK_COLORS = {
  clay: '#f0a487',
  forest: '#86c9a5',
  lichen: '#a8b5ad',
  iris: '#b7a6e6',
} as const

/** Four of the seven roles coloured from the brand; `constant`, `function` and `variable` left out. */
const BRAND_TOKENS = { comment: 'lichen', keyword: 'clay', string: 'forest', tag: 'iris' } as const

/** A design colouring its code from its own tokens, following the visitor's scheme. */
const TOKENS_DESIGN = {
  colorScheme: 'system',
  colors: BRAND_COLORS,
  darkColors: BRAND_DARK_COLORS,
  code: { tokens: BRAND_TOKENS },
} as const

/** The same design colouring one role with a token whose colours are given here. */
const designWithComment = (light: string, dark: string | undefined) => ({
  colorScheme: 'system',
  colors: { ...BRAND_COLORS, mist: light },
  darkColors: dark === undefined ? BRAND_DARK_COLORS : { ...BRAND_DARK_COLORS, mist: dark },
  code: { tokens: { ...BRAND_TOKENS, comment: 'mist' } },
})

/** Each brand token as the `[r, g, b]` it paints, in each scheme. */
const RGB = {
  lichen: { light: [74, 107, 92], dark: [168, 181, 173] },
  clay: { light: [154, 59, 31], dark: [240, 164, 135] },
  forest: { light: [47, 107, 79], dark: [134, 201, 165] },
  iris: { light: [91, 74, 138], dark: [183, 166, 230] },
} as const

/** The install guide (a YAML fence and a TypeScript fence) under the `design` given. */
const installGuideApp = (design: Record<string, unknown>) =>
  ({
    name: 'atelier-verdier-install',
    design,
    pages: [
      {
        id: '1',
        name: 'install',
        path: '/install',
        components: [],
        markdown: { content: COMMENTED_FENCES, layout: 'prose' },
      },
    ],
  }) as const

/** One highlighted span as a reader's browser paints it. */
interface PaintedSpan {
  readonly text: string
  readonly classes: string
  readonly rgb: readonly number[]
}

/** Every non-blank token span under `scope`, with its classes and its computed ink. */
async function paintedSpans(scope: Locator): Promise<readonly PaintedSpan[]> {
  return scope.evaluate((root) => {
    // eslint-disable-next-line unicorn/consistent-function-scoping -- runs in the page; hoisting it out of the serialised callback would make it unreachable at runtime
    function toRgb(value: string): readonly number[] {
      const canvas = document.createElement('canvas')
      canvas.width = 1
      canvas.height = 1
      const ctx = canvas.getContext('2d')!
      ctx.fillStyle = '#7f7f7f'
      ctx.fillStyle = value
      ctx.fillRect(0, 0, 1, 1)
      const data = ctx.getImageData(0, 0, 1, 1).data
      return [data[0] ?? 0, data[1] ?? 0, data[2] ?? 0]
    }
    return [...root.querySelectorAll('code span[class*="tok-"]')]
      .filter((span) => (span.textContent ?? '').trim().length > 0)
      .map((span) => ({
        text: (span.textContent ?? '').trim(),
        classes: span.getAttribute('class') ?? '',
        rgb: toRgb(getComputedStyle(span).color),
      }))
  })
}

/** The first span whose trimmed text is `text`; fails the test when there is none. */
const spanOf = (spans: readonly PaintedSpan[], text: string): PaintedSpan => {
  const span = spans.find((candidate) => candidate.text === text)
  expect(span, `no highlighted span reads "${text}"`).toBeDefined()
  return span!
}

/** The install guide's two fences, read span by span: the TypeScript one first, then the YAML one. */
interface GuideSpans {
  readonly typescript: readonly PaintedSpan[]
  readonly yaml: readonly PaintedSpan[]
}

/** Opens the install guide in one scheme, proves the scheme took, and reads both fences' spans. */
async function readGuideIn(page: Page, scheme: 'light' | 'dark'): Promise<GuideSpans> {
  await page.emulateMedia({ colorScheme: scheme })
  await page.goto('/install')
  if (scheme === 'dark') await expect(page.locator('html')).toHaveClass(/dark/)
  else await expect(page.locator('html')).not.toHaveClass(/dark/)
  const fences = page.locator('pre.shiki')
  await expect(fences).toHaveCount(2)
  return { typescript: await paintedSpans(fences.nth(0)), yaml: await paintedSpans(fences.nth(1)) }
}

/** The lowest `N.NN:1` ratio a refusal names, or `undefined` when it names none. */
const reportedRatio = (output: string): number | undefined => {
  const ratios = [...output.matchAll(/(\d+(?:\.\d+)?):1/g)].map((match) => Number(match[1]))
  return ratios.length > 0 ? Math.min(...ratios) : undefined
}

/**
 * The criterion `-020` … `-022` share: the install guide colouring its comments
 * from `design` validates only when the role is legible, and the refusal names
 * the role, the scheme and a ratio under 4.5:1. The control — the same guide on
 * the brand palette — must validate, so the refusal is about the colour alone.
 */
const expectCommentRoleRefused = async (
  design: Record<string, unknown>,
  scheme: 'light' | 'dark'
): Promise<void> => {
  const control = await validateConfig(installGuideApp(TOKENS_DESIGN))
  expect(control.exitCode, `the brand palette is refused:\n${control.stderr}`).toBe(0)

  const result = await validateConfig(installGuideApp(design))
  const output = `${result.stdout}\n${result.stderr}`
  expect(result.exitCode, 'an illegible comment colour was accepted').not.toBe(0)
  expect(output).toContain('design.code.tokens.comment')
  expect(output).toMatch(new RegExp(`\\b${scheme}\\b`, 'i'))
  const ratio = reportedRatio(output)
  expect(ratio, `the refusal names no measured ratio:\n${output}`).toBeDefined()
  expect(ratio!).toBeLessThan(4.5)
}

test.describe('US-THEMING-THEME-AWARE-COMPONENTS-004: Code Block Theme Token — the code coloured from the design', () => {
  test(
    'APP-THEME-CODEBLOCK-017: with `design.code.tokens`, a markdown fence paints each declared role in its token, in both schemes, and every span of a role carries its role class',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an install guide whose design colours comments, keywords,
      // strings and tags from its own clay / forest / lichen / iris tokens
      await startServerWithSchema(installGuideApp(TOKENS_DESIGN))

      // WHEN: a reader whose system is light opens the guide
      const light = await readGuideIn(page, 'light')

      // THEN: the YAML comment, key and value, and the TypeScript keyword, each
      // carry their role's class and paint their token's light value
      const comment = spanOf(light.yaml, '# the app name and its version')
      expect(comment.classes).toMatch(/\btok-comment\b/)
      expect(comment.rgb).toEqual(RGB.lichen.light)
      const key = spanOf(light.yaml, 'name')
      expect(key.classes).toMatch(/\btok-tag\b/)
      expect(key.rgb).toEqual(RGB.iris.light)
      const value = spanOf(light.yaml, 'crm')
      expect(value.classes).toMatch(/\btok-string\b/)
      expect(value.rgb).toEqual(RGB.forest.light)
      const keyword = spanOf(light.typescript, 'export')
      expect(keyword.classes).toMatch(/\btok-keyword\b/)
      expect(keyword.rgb).toEqual(RGB.clay.light)

      // AND: the TypeScript comment is the same role, in the same colour
      expect(spanOf(light.typescript, '// Greet a reader by name').rgb).toEqual(RGB.lichen.light)

      // WHEN: a reader whose system is dark opens it
      const dark = await readGuideIn(page, 'dark')

      // THEN: each role repaints in its token's `darkColors` value
      expect(spanOf(dark.yaml, '# the app name and its version').rgb).toEqual(RGB.lichen.dark)
      expect(spanOf(dark.yaml, 'name').rgb).toEqual(RGB.iris.dark)
      expect(spanOf(dark.yaml, 'crm').rgb).toEqual(RGB.forest.dark)
      expect(spanOf(dark.typescript, 'export').rgb).toEqual(RGB.clay.dark)

      // AND: the colouring stays class-based
      await expect(page.locator('pre.shiki [style], pre.shiki[style]')).toHaveCount(0)
    }
  )

  test(
    'APP-THEME-CODEBLOCK-018: a role left out of `design.code.tokens` keeps the default pair colour in both schemes, and its spans still carry the role class',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the same guide, whose design gives no colour to `function` or
      // `constant`
      await startServerWithSchema(installGuideApp(TOKENS_DESIGN))

      // WHEN: it is read in the light scheme
      const light = await readGuideIn(page, 'light')

      // THEN: the function name and the number carry their role classes and
      // keep github-light's own colours (#6F42C1, #005CC5)
      const name = spanOf(light.typescript, 'greet')
      expect(name.classes).toMatch(/\btok-function\b/)
      expect(name.rgb).toEqual([111, 66, 193])
      const version = spanOf(light.yaml, '1')
      expect(version.classes).toMatch(/\btok-constant\b/)
      expect(version.rgb).toEqual([0, 92, 197])

      // WHEN: it is read in the dark scheme
      const dark = await readGuideIn(page, 'dark')

      // THEN: they keep github-dark's own colours (#B392F0, #79B8FF)
      expect(spanOf(dark.typescript, 'greet').rgb).toEqual([179, 146, 240])
      expect(spanOf(dark.yaml, '1').rgb).toEqual([121, 184, 255])
    }
  )

  test(
    'APP-THEME-CODEBLOCK-019: a `code` component and a code block in an ai-chat answer paint the declared roles in the same colours as a markdown fence',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, ai }) => {
      // GIVEN: the docs app with a `code` component, a markdown guide and a
      // bookkeeper, on the brand design
      await startServerWithSchema(threeSurfacesApp(TOKENS_DESIGN))

      // WHEN: a reader whose system is light opens the component page, then the guide
      await page.emulateMedia({ colorScheme: 'light' })
      for (const path of ['/component', '/guide']) {
        await page.goto(path)
        await expect(page.locator('html')).not.toHaveClass(/dark/)
        const pre = page.locator('pre.shiki').first()
        await expect(pre).toBeVisible()

        // THEN: `export` is a keyword, painted clay
        const keyword = spanOf(await paintedSpans(pre), 'export')
        expect(keyword.classes, `${path} names no keyword role`).toMatch(/\btok-keyword\b/)
        expect(keyword.rgb, `${path} paints the keyword off-brand`).toEqual(RGB.clay.light)
      }

      // AND: in the dark scheme the component repaints in clay's dark value
      await page.emulateMedia({ colorScheme: 'dark' })
      await page.goto('/component')
      await expect(page.locator('html')).toHaveClass(/dark/)
      expect(spanOf(await paintedSpans(page.locator('pre.shiki').first()), 'export').rgb).toEqual(
        RGB.clay.dark
      )

      // WHEN: Claire asks the bookkeeper, light scheme, for the helper
      await createAuthenticatedUser(CLAIRE)
      await ai.seedStreamResponse('due date', [DUE_DATE_ANSWER])
      await page.emulateMedia({ colorScheme: 'light' })
      const answer = await answerCodeSurface(page)

      // THEN: the answer's keyword is the same clay
      const answered = spanOf(await paintedSpans(answer), 'export')
      expect(answered.classes).toMatch(/\btok-keyword\b/)
      expect(answered.rgb).toEqual(RGB.clay.light)
    }
  )

  test(
    'APP-THEME-CODEBLOCK-020: `sovrium validate` refuses a role whose light-scheme colour is under 4.5:1 on the light code block, naming the role, the light scheme and the measured ratio',
    { tag: ['@spec', '@domain:theming'] },
    async () => {
      // GIVEN: the install guide on the brand palette, which validates, as the control
      // WHEN: its comments are coloured `mist`, a grey-green #7c8a82 that reads
      // 3.31:1 on the light block (its dark value #a8b5ad is legible)
      // THEN: validate refuses it, naming `design.code.tokens.comment`, the
      // light scheme and a ratio under 4.5:1
      await expectCommentRoleRefused(designWithComment('#7c8a82', '#a8b5ad'), 'light')
    }
  )

  test(
    'APP-THEME-CODEBLOCK-021: `sovrium validate` refuses a role whose colour clears 4.5:1 on the bare light block but not on the tint of an added or highlighted line',
    { tag: ['@spec', '@domain:theming'] },
    async () => {
      // GIVEN: the brand palette, which validates, as the control
      // WHEN: comments are coloured #62716a: 4.71:1 on the bare light block,
      // 4.23:1 on the 5 % tint an added or highlighted line lays over it
      // THEN: validate refuses it in the light scheme, with a ratio under 4.5:1
      await expectCommentRoleRefused(designWithComment('#62716a', '#a8b5ad'), 'light')
    }
  )

  test(
    'APP-THEME-CODEBLOCK-022: `sovrium validate` refuses a role whose dark-scheme colour is under 4.5:1 on the dark code block, whether from `darkColors` or kept from the light value',
    { tag: ['@spec', '@domain:theming'] },
    async () => {
      // GIVEN: the brand palette, which validates, as the control
      // WHEN: comments are coloured #4a6b5c (5.43:1 on the light block) and the
      // token has no `darkColors` entry, so the dark scheme keeps it: 3.28:1 on
      // the near-black chrome
      // THEN: validate refuses it, naming the role and the dark scheme
      await expectCommentRoleRefused(designWithComment('#4a6b5c', undefined), 'dark')

      // WHEN: the token declares a dark value that is itself too dim, #5b4a8a
      // (2.58:1 on the dark chrome)
      // THEN: it is refused the same way
      await expectCommentRoleRefused(designWithComment('#4a6b5c', '#5b4a8a'), 'dark')
    }
  )

  test(
    'APP-THEME-CODEBLOCK-023: `sovrium validate` refuses an unknown role under `design.code.tokens`, listing the accepted roles, and a role whose value is not a declared colour token',
    { tag: ['@spec', '@domain:theming'] },
    async () => {
      // GIVEN: the brand palette, which validates, as the control
      const control = await validateConfig(installGuideApp(TOKENS_DESIGN))
      expect(control.exitCode, `the brand palette is refused:\n${control.stderr}`).toBe(0)

      // WHEN: the author writes a `key` role, which is not a role
      const unknownRole = await validateConfig(
        installGuideApp({ ...TOKENS_DESIGN, code: { tokens: { ...BRAND_TOKENS, key: 'iris' } } })
      )
      const unknownOutput = `${unknownRole.stdout}\n${unknownRole.stderr}`

      // THEN: it is refused at `design.code.tokens`, every accepted role listed
      expect(unknownRole.exitCode).not.toBe(0)
      expect(unknownOutput).toContain("Unknown property 'key'")
      expect(unknownOutput).toContain('design.code.tokens')
      const accepted = /Accepted here: ([^\n]+)/.exec(unknownOutput)?.[1] ?? ''
      expect(accepted.split(/,\s*/).toSorted()).toEqual([...CODE_TOKEN_ROLES].toSorted())

      // WHEN: a role names a literal colour instead of a token
      const literal = await validateConfig(
        installGuideApp({ ...TOKENS_DESIGN, code: { tokens: { comment: '#4a6b5c' } } })
      )

      // THEN: it is refused, naming the role
      expect(literal.exitCode, 'a literal colour was accepted as a role value').not.toBe(0)
      expect(`${literal.stdout}\n${literal.stderr}`).toContain('design.code.tokens.comment')

      // WHEN: a role names a token the design never declares
      const undeclared = await validateConfig(
        installGuideApp({ ...TOKENS_DESIGN, code: { tokens: { comment: 'moss' } } })
      )
      const undeclaredOutput = `${undeclared.stdout}\n${undeclared.stderr}`

      // THEN: it is refused, naming the role and the missing token
      expect(undeclared.exitCode, 'an undeclared token was accepted').not.toBe(0)
      expect(undeclaredOutput).toContain('design.code.tokens.comment')
      expect(undeclaredOutput).toContain('moss')
    }
  )

  test(
    'APP-THEME-CODEBLOCK-024: with no `design.code`, no token span carries a role class, the stylesheet carries no role rule, and comments keep the default pair colour',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      const roleClass = new RegExp(`\\btok-(?:${CODE_TOKEN_ROLES.join('|')})\\b`)

      // GIVEN (control): the guide on the brand design names its roles
      await startServerWithSchema(installGuideApp(TOKENS_DESIGN))
      expect(spanOf((await readGuideIn(page, 'light')).typescript, 'export').classes).toMatch(
        roleClass
      )

      // WHEN: the same guide is served with the same colours and no `design.code`
      await startServerWithSchema(
        installGuideApp({
          colorScheme: 'system',
          colors: BRAND_COLORS,
          darkColors: BRAND_DARK_COLORS,
        }),
        { freshDatabase: true }
      )
      const guide = await readGuideIn(page, 'light')
      const spans = [...guide.typescript, ...guide.yaml]

      // THEN: no span carries a role class
      expect(spans.length).toBeGreaterThan(10)
      expect(spans.filter((span) => roleClass.test(span.classes))).toEqual([])

      // AND: the stylesheet carries no role rule
      const css = await (await page.request.get('/assets/output.css')).text()
      expect(css).not.toMatch(/\.tok-(?:comment|keyword|string|constant|function|tag|variable)\b/)

      // AND: a comment keeps the default pair's floored grey (#59636E)
      expect(spanOf(guide.yaml, '# the app name and its version').rgb).toEqual([89, 99, 110])
    }
  )

  test(
    "APP-THEME-CODEBLOCK-025: a `code` component placed in a breakpoint's `responsive` children paints the declared roles like one placed in the page's own components",
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an invoicing docs page on the brand design, whose helper is shown
      // inline AND, from the `md` breakpoint up, in a wider panel that swaps the
      // container's children for a second copy of the same `code` block
      const helper = 'export const dueDate = (issued: Date): Date => addDays(issued, 30)'
      await startServerWithSchema({
        name: 'atelier-verdier-docs',
        design: TOKENS_DESIGN,
        pages: [
          {
            id: '1',
            name: 'due-dates',
            path: '/due-dates',
            components: [
              {
                type: 'code',
                props: { language: 'typescript', 'data-testid': 'helper-inline' },
                content: helper,
              },
              {
                type: 'container',
                children: [{ type: 'text', content: 'Open this page on a wider screen.' }],
                responsive: {
                  md: {
                    children: [
                      {
                        type: 'code',
                        props: { language: 'typescript', 'data-testid': 'helper-wide' },
                        content: helper,
                      },
                    ],
                  },
                },
              },
            ],
          },
        ],
      })

      // WHEN: a reader on a desktop screen, light scheme, opens the page
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.emulateMedia({ colorScheme: 'light' })
      await page.goto('/due-dates')
      await expect(page.locator('html')).not.toHaveClass(/dark/)

      // THEN (control): the inline block names its keyword role and paints it clay
      const inline = page.getByTestId('helper-inline')
      await expect(inline).toBeVisible()
      const inlineKeyword = spanOf(await paintedSpans(inline), 'export')
      expect(inlineKeyword.classes).toMatch(/\btok-keyword\b/)
      expect(inlineKeyword.rgb).toEqual(RGB.clay.light)

      // AND: the breakpoint's block is drawn the same way — its keyword carries
      // its role class and is painted clay
      const wide = page.getByTestId('helper-wide')
      await expect(wide).toBeVisible()
      const wideKeyword = spanOf(await paintedSpans(wide), 'export')
      expect(wideKeyword.classes, 'the breakpoint block names no keyword role').toMatch(
        /\btok-keyword\b/
      )
      expect(wideKeyword.rgb, 'the breakpoint block paints the keyword off-brand').toEqual(
        RGB.clay.light
      )

      // AND: it is the same copyable command block as the inline one
      await expect(wide).toHaveAttribute('data-code-command', 'true')

      // AND: in the dark scheme the breakpoint's block repaints in clay's dark value
      await page.emulateMedia({ colorScheme: 'dark' })
      await page.goto('/due-dates')
      await expect(page.locator('html')).toHaveClass(/dark/)
      expect(spanOf(await paintedSpans(page.getByTestId('helper-wide')), 'export').rgb).toEqual(
        RGB.clay.dark
      )
    }
  )
})
