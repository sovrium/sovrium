/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { setDarkMode } from '@/specs/design-system/fixtures/theme'
import { test, expect, freshOnFirstBoot } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import {
  expectBoxShadowDrawn,
  expectTokenBound,
  expectTokenNotBound,
} from '@/specs/fixtures/token-contract'
import type { ServerFixtures } from '@/specs/fixtures'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the `code-editor` component type
 *
 * User Story: US-DESIGN-SYSTEM-COMPONENT-TYPES-FORM-CONTROLS-CODE-EDITOR
 *
 * Source: src/domain/models/app/pages/components/component-types/form-controls/code-editor.ts
 *         src/presentation/islands/parts/code-editor-field/
 *
 * ─── SOME ASSERTIONS ADDRESS CODEMIRROR'S OWN CLASSES, DELIBERATELY ─────────
 *
 * `.cm-gutters` and `.cm-line` are the library's, not ours, and that is what
 * makes them the right target here: "line numbers" IS the gutter CodeMirror
 * draws, and a `data-*` alias over it would let a renderer satisfy the
 * attribute while mounting no editor. Parts we own — the value contract, the
 * reserved box — are addressed by our own vocabulary.
 *
 * ─── HIGHLIGHTING IS ASSERTED AS STRUCTURE, NOT AS A CLASS NAME ────────────
 *
 * CodeMirror 6's default highlighter generates its class names from the theme
 * at runtime — a probe against this build read `ͼb`, `ͼg`, `ͼd` — so a spec
 * pinning `.tok-*` or any other literal prefix pins one build's artefact. What
 * is stable is that a recognised grammar SPLITS a line into styled spans and an
 * unrecognised one leaves it as a single unstyled run.
 *
 * Both halves are asserted through RETRYING matchers: CodeMirror tokenises after mount, and a bare
 * `.count()` does not wait.
 * The known side doubles as the positive control for the unknown side's
 * absence, which is what stops the `toHaveCount(0)` from passing vacuously
 * against an editor that never mounted at all.
 *
 * ─── THE UNKNOWN-GRAMMAR CRITERION IS THE ONE THAT EARNS THE OPEN STRING ────
 *
 * `language` is an open string precisely because an unrecognised value must
 * still edit text rather than fail. `-003` asserts both halves of that in one
 * test: a known grammar colours its keywords, an unknown one leaves the same
 * source uncoloured and intact. Asserting only the first would leave the open
 * string looking like an oversight.
 */

const buildApp = (components: readonly unknown[]) => ({
  name: 'kit-code-editor-app',
  pages: [
    {
      name: 'Kit',
      path: '/kit',
      meta: { lang: 'en-US', title: 'Kit', description: 'The code-editor component type' },
      components,
    },
  ],
})

/** Three lines, so the gutter has something to count. */
const YAML_SOURCE = 'tables:\n  - name: invoices\n    fields: [client, amount]'

/** The rendered height of one editor, or 0 when it has no box at all. */
const boxHeight = async (page: Page, testId: string): Promise<number> => {
  const rect = await page.getByTestId(testId).boundingBox()
  return rect === null ? 0 : rect.height
}

/** The fixtures the shared criterion body below reads. */
type Fixtures = { readonly page: Page } & Pick<ServerFixtures, 'startServerWithSchema'>

/**
 * APP-DESIGN-SYSTEM-COMPONENT-CODE-EDITOR-007, as one callable body: the @spec test below and the
 * regression both run it, so the two cannot drift apart.
 *
 * The `expect` PREFIX is load-bearing, not a naming preference. A factored criterion leaves no
 * literal `expect(` in the test body that calls it, and `check-progress`'s zero-assertion rule
 * reads the body statically — so a helper named otherwise would read as a test that asserts
 * nothing. The prefix is the same transitive-assertion convention the
 * `expect401Unauthorized`-style fixture helpers rely on.
 */
const expectSurfaceFollowsScheme = async ({ page, startServerWithSchema }: Fixtures) => {
  // GIVEN: A code editor on a page
  await startServerWithSchema(
    buildApp([
      {
        type: 'code-editor',
        name: 'source',
        language: 'yaml',
        value: YAML_SOURCE,
        props: { 'data-testid': 'editor' },
      },
    ])
  )
  await page.goto('/kit')
  await waitForIslandReady(page, '[data-island="code-editor"]')

  const surface = page.getByTestId('editor').locator('.cm-editor')
  const content = surface.locator('.cm-content')

  // WHEN: The page is read in each scheme
  for (const dark of [false, true]) {
    await setDarkMode(page, dark)

    // THEN: The editor's own ground is the card role in this scheme — a
    // token-contract read rather than a colour, so it survives a repaint of
    // the palette. Without it CodeMirror's built-in light theme would paint the surface under text
    // drawn in Sovrium's tokens
    await expectTokenBound(surface, 'background-color', ['--color-card', '--card'])

    // And the text is the foreground role on that ground, which is the thing a
    // reader actually needs: two grounds can follow the scheme and still carry
    // the wrong ink
    await expectTokenBound(content, 'color', ['--color-foreground', '--foreground'])
  }
}

/**
 * The rendered width of a line's TEXT, not of the block that holds it.
 *
 * `.cm-line` is a block inside a flex-growing `.cm-content`, so its own box is
 * the editor's full width and is identical for every line. A Range over its
 * contents measures what a reader actually sees.
 */
const runWidth = (line: Locator): Promise<number> =>
  line.evaluate((el) => {
    const range = document.createRange()
    range.selectNodeContents(el)
    return range.getBoundingClientRect().width
  })

test.describe('US-DESIGN-SYSTEM-COMPONENT-TYPES-FORM-CONTROLS-CODE-EDITOR: code-editor', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-CODE-EDITOR-001: should draw one gutter row per line by default',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Three lines of config, with nothing said about the gutter
      await startServerWithSchema(
        buildApp([
          {
            type: 'code-editor',
            label: 'Config',
            name: 'config',
            language: 'yaml',
            value: YAML_SOURCE,
            props: { 'data-testid': 'config' },
          },
        ])
      )

      // WHEN: The page is opened and the editor has mounted
      await page.goto('/kit')
      await waitForIslandReady(page, '[data-island="code-editor"]')
      const editor = page.getByTestId('config')

      // THEN: CodeMirror is really there — three lines of content …
      await expect(editor.locator('.cm-line')).toHaveCount(3)

      // … and the gutter counts them. `1` alone would pass a "gutter exists"
      // check while the editor held one line of the three
      await expect(editor.locator('.cm-gutters')).toHaveCount(1)
      await expect(editor.locator('.cm-gutters')).toContainText('3')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-CODE-EDITOR-002: should drop the gutter when line numbers are turned off',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The same source with the gutter declared off
      await startServerWithSchema(
        buildApp([
          {
            type: 'code-editor',
            name: 'expression',
            language: 'yaml',
            value: YAML_SOURCE,
            lineNumbers: false,
            props: { 'data-testid': 'bare' },
          },
        ])
      )

      // WHEN: The page is opened and the editor has mounted
      await page.goto('/kit')
      await waitForIslandReady(page, '[data-island="code-editor"]')
      const editor = page.getByTestId('bare')

      // THEN: The lines are still there and the gutter is not — an editor that
      // merely hid the numbers would keep the column and the indent
      await expect(editor.locator('.cm-line')).toHaveCount(3)
      await expect(editor.locator('.cm-gutters')).toHaveCount(0)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-CODE-EDITOR-003: should highlight a known grammar and leave an unknown one plain',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The same source under a grammar that ships and one that does not
      const source = 'const total = 1 + 2'
      await startServerWithSchema(
        buildApp([
          {
            type: 'code-editor',
            name: 'known',
            language: 'javascript',
            value: source,
            props: { 'data-testid': 'known' },
          },
          {
            type: 'code-editor',
            name: 'unknown',
            language: 'cobol',
            value: source,
            props: { 'data-testid': 'unknown' },
          },
        ])
      )

      // WHEN: The page is opened and the editors have mounted
      await page.goto('/kit')
      await waitForIslandReady(page, '[data-island="code-editor"]')

      // THEN: The known grammar SPLITS the line into styled spans, one per
      // token. Asserted as the span count rather than by class name on
      // purpose: CodeMirror 6's default highlighter generates its class names
      // (`ͼ1a`, `ͼ1b`, …) from the theme at runtime, so any literal prefix a
      // spec pinned would be an artefact of one build
      await expect(page.getByTestId('known').locator('.cm-line > span').first()).toBeAttached()

      // AND: The unknown grammar edits the same text as ONE unstyled run — not
      // an error, not an empty box. That is the exact behaviour that makes
      // `language` an open string rather than a closed vocabulary
      await expect(page.getByTestId('unknown').locator('.cm-line > span')).toHaveCount(0)
      await expect(page.getByTestId('unknown').locator('.cm-content')).toContainText(source)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-CODE-EDITOR-004: should carry no submit control of any kind',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A bare editor on a page with nothing else on it
      await startServerWithSchema(
        buildApp([
          {
            type: 'code-editor',
            label: 'Config',
            name: 'config',
            language: 'yaml',
            value: YAML_SOURCE,
            props: { 'data-testid': 'config' },
          },
        ])
      )

      // WHEN: The page is opened and the editor has mounted
      await page.goto('/kit')
      await waitForIslandReady(page, '[data-island="code-editor"]')
      const editor = page.getByTestId('config')

      // THEN: Nothing here writes anywhere: a VALUE editor has no Save button of its own
      await expect(editor.locator('button[type="submit"]')).toHaveCount(0)
      await expect(editor.getByRole('button', { name: /save|apply|publish|submit/i })).toHaveCount(
        0
      )
      await expect(editor.locator('form')).toHaveCount(0)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-CODE-EDITOR-005: should refuse edits when read-only while keeping the text reachable',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A snippet a reader is meant to copy but not change
      await startServerWithSchema(
        buildApp([
          {
            type: 'code-editor',
            name: 'snippet',
            language: 'yaml',
            value: YAML_SOURCE,
            readOnly: true,
            props: { 'data-testid': 'snippet' },
          },
        ])
      )

      // WHEN: The page is opened and someone types into it
      await page.goto('/kit')
      await waitForIslandReady(page, '[data-island="code-editor"]')
      const editor = page.getByTestId('snippet')
      await editor.locator('.cm-content').click()
      await page.keyboard.type('DROP TABLE invoices')

      // THEN: Nothing changed — neither on screen nor in the submitted value
      await expect(editor.locator('.cm-content')).not.toContainText('DROP TABLE')
      await expect(editor.locator('input[type="hidden"][name="snippet"]')).toHaveValue(YAML_SOURCE)

      // AND: The text is still selectable. Read-only is not disabled, and a
      // greyed-out snippet reads as unavailable rather than as fixed
      await expect(editor.locator('.cm-content')).not.toHaveAttribute('aria-disabled', 'true')
      const selectable = await editor
        .locator('.cm-content')
        .evaluate((el) => getComputedStyle(el).userSelect)
      expect(selectable).not.toBe('none')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-CODE-EDITOR-006: should reserve the height its minimum asks for',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The same one-line value under two different minimums
      await startServerWithSchema(
        buildApp([
          {
            type: 'code-editor',
            name: 'short',
            language: 'yaml',
            value: 'tables: []',
            minLines: 3,
            props: { 'data-testid': 'short' },
          },
          {
            type: 'code-editor',
            name: 'tall',
            language: 'yaml',
            value: 'tables: []',
            minLines: 10,
            props: { 'data-testid': 'tall' },
          },
        ])
      )

      // WHEN: The page is opened and the editors have mounted
      await page.goto('/kit')
      await waitForIslandReady(page, '[data-island="code-editor"]')
      const height = async (id: string) => {
        const rect = await page.getByTestId(id).boundingBox()
        return rect === null ? 0 : rect.height
      }

      // THEN: The taller minimum claims a taller box for the same content —
      // the fact that stops a form settling twice as its editors arrive.
      // Comparing the two is what makes this independent of the row height
      expect(await height('tall')).toBeGreaterThan(await height('short'))
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-CODE-EDITOR-007: should paint its own surface from the scheme, not from the library default',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A code editor on a page
      // WHEN: The page is read in the light scheme, then the dark one
      // THEN: The editor's own ground moves with the scheme and its text stays legible against it
      //
      // The body lives in the helper above so the regression runs the same steps; the three lines
      // here are the summary the file's reader scans.
      await expectSurfaceFollowsScheme({ page, startServerWithSchema })
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-CODE-EDITOR-REGRESSION: an author places a code control on a page',
    { tag: ['@regression', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      test.setTimeout(60_000)

      await test.step('Setup: a gutter-bearing editor, a gutterless one and a read-only snippet', async () => {
        await startServerWithSchema(
          buildApp([
            {
              type: 'code-editor',
              label: 'Config',
              name: 'config',
              language: 'yaml',
              value: YAML_SOURCE,
              props: { 'data-testid': 'config' },
            },
            {
              type: 'code-editor',
              name: 'bare',
              language: 'cobol',
              value: YAML_SOURCE,
              lineNumbers: false,
              props: { 'data-testid': 'bare' },
            },
            {
              type: 'code-editor',
              name: 'snippet',
              language: 'yaml',
              value: YAML_SOURCE,
              readOnly: true,
              props: { 'data-testid': 'snippet' },
            },
            {
              type: 'code-editor',
              name: 'tall',
              language: 'yaml',
              value: 'tables: []',
              minLines: 10,
              props: { 'data-testid': 'tall' },
            },
          ])
        )
        await page.goto('/kit')
        await waitForIslandReady(page, '[data-island="code-editor"]')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-CODE-EDITOR-001: the gutter counts the lines', async () => {
        await expect(page.getByTestId('config').locator('.cm-line')).toHaveCount(3)
        await expect(page.getByTestId('config').locator('.cm-gutters')).toContainText('3')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-CODE-EDITOR-002: turning it off removes it', async () => {
        await expect(page.getByTestId('bare').locator('.cm-gutters')).toHaveCount(0)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-CODE-EDITOR-003: an unknown grammar stays plain', async () => {
        await expect(page.getByTestId('bare').locator('.cm-line > span')).toHaveCount(0)
        await expect(page.getByTestId('config').locator('.cm-line > span').first()).toBeAttached()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-CODE-EDITOR-004: no submit control', async () => {
        await expect(page.getByTestId('config').locator('button[type="submit"]')).toHaveCount(0)
        await expect(page.getByTestId('config').locator('form')).toHaveCount(0)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-CODE-EDITOR-006: a taller minimum claims a taller box', async () => {
        // Read off the two editors already on the page: `config` declares no
        // minimum and `snippet` none either, so the comparison that matters
        // here is against a third that does. Booting one is cheaper than
        // carrying a fourth editor through every step above.
        expect(await boxHeight(page, 'config')).toBeGreaterThan(0)
        expect(await boxHeight(page, 'tall')).toBeGreaterThan(await boxHeight(page, 'config'))
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-CODE-EDITOR-005: read-only refuses the keystroke', async () => {
        const snippet = page.getByTestId('snippet')
        await snippet.locator('.cm-content').click()
        await page.keyboard.type('DROP TABLE invoices')
        await expect(snippet.locator('input[type="hidden"][name="snippet"]')).toHaveValue(
          YAML_SOURCE
        )
      })

      // ── Story: APP-DESIGN-SYSTEM-COMPONENT-CODE-EDITOR-REGRESSION-2 ──
      {
        await test.step('APP-DESIGN-SYSTEM-COMPONENT-CODE-EDITOR-REGRESSION-2: the editor’s own surface follows the scheme — APP-DESIGN-SYSTEM-COMPONENT-CODE-EDITOR-007: the surface is painted from the scheme', async () => {
          await expectSurfaceFollowsScheme({
            page,
            startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
          })
        })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-CODE-EDITOR-008: an existing tab draws at the declared indent width', async () => {
          // The SAME tab-indented source in two editors, at 2 and at 8. A literal
          // `\t` is load-bearing: a source indented with SPACES renders
          // identically whatever `tabSize` says, so it could not tell a working
          // implementation from a broken one.
          await startServerWithSchema(
            buildApp([
              {
                type: 'code-editor',
                name: 'narrow',
                language: 'yaml',
                value: 'root:\n\tchild: 1\n',
                tabSize: 2,
                props: { 'data-testid': 'narrow' },
              },
              {
                type: 'code-editor',
                name: 'wide',
                language: 'yaml',
                value: 'root:\n\tchild: 1\n',
                tabSize: 8,
                props: { 'data-testid': 'wide' },
              },
            ])
          )
          await page.goto('/kit')
          const narrowLine = page.getByTestId('narrow').locator('.cm-line').nth(1)
          const wideLine = page.getByTestId('wide').locator('.cm-line').nth(1)
          await expect(narrowLine).toBeVisible()
          await expect(wideLine).toBeVisible()

          // Measured over a RANGE rather than the line's box: `.cm-line` is a
          // block inside a content area that flex-grows to the editor's width, so
          // a bounding-box comparison is unsatisfiable by any implementation. The
          // two numbers are compared against each other, never a constant, so
          // this pins the behaviour and not a font.
          const narrowWidth = await runWidth(narrowLine)
          const wideWidth = await runWidth(wideLine)
          expect(narrowWidth, 'the narrow editor measured nothing').toBeGreaterThan(0)
          expect(
            wideWidth,
            'the tab drew the same width at 2 and at 8, so `tabSize` never reached the rendering'
          ).toBeGreaterThan(narrowWidth)
        })
      }

      // ── The editor on the shadcn/ui anatomy (009, 010) ──
      {
        await test.step('APP-DESIGN-SYSTEM-COMPONENT-CODE-EDITOR-009: the frame is an input group and the gutter is muted', async () => {
          await startServerWithSchema(buildApp([CONFIG_EDITOR]))
          await page.goto('/kit')
          await waitForIslandReady(page, '[data-island="code-editor"]')
          const frame = page.getByTestId('config').locator('[data-slot="input-group"]')
          await expect(frame.locator('.cm-editor')).toHaveCount(1)
          await expectTokenBound(
            frame.locator('.cm-gutters .cm-gutterElement').last(),
            'color',
            CODE_MUTED_FOREGROUND
          )
        })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-CODE-EDITOR-010: focus rings the frame', async () => {
          const frame = page.getByTestId('config').locator('[data-slot="input-group"]')
          await page.getByTestId('config').locator('.cm-content').focus()
          await expectBoxShadowDrawn(frame, true)
          await expectTokenBound(frame, 'border-top-color', CODE_RING)
        })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-CODE-EDITOR-011: the read-only snippet lies on the muted ground', async () => {
          await startServerWithSchema(buildApp(READ_ONLY_AND_EDITABLE))
          await page.goto('/kit')
          await waitForIslandReady(page, '[data-island="code-editor"]')
          await expect(page.getByTestId('snippet').locator('.cm-editor')).toHaveCSS(
            'background-color',
            await mutedHalf(page)
          )
          await expectTokenBound(
            page.getByTestId('draft').locator('.cm-editor'),
            'background-color',
            ['--color-card', '--card']
          )
        })
      }
    }
  )

  /**
   * `tabSize` sets how wide a tab DRAWS as well as what the Tab KEY inserts: the field is *"Width
   * of one indent level in spaces"*, so a file that already contains tab characters renders wider
   * at 8 than at 2.
   * ─── WHY THE SOURCE CONTAINS A LITERAL TAB ─────────────────────────────────
   *
   * A source indented with SPACES renders at the same width whatever `tabSize`
   * says, because spaces are spaces — so it cannot tell a working
   * implementation from a broken one. The measurement only means something over
   * a real `\t`.
   */
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-CODE-EDITOR-008: should draw an existing tab at the declared indent width',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the same tab-indented source in two editors, at 2 and at 8
      await startServerWithSchema(
        buildApp([
          {
            type: 'code-editor',
            name: 'narrow',
            language: 'yaml',
            value: 'root:\n\tchild: 1\n',
            tabSize: 2,
            props: { 'data-testid': 'narrow' },
          },
          {
            type: 'code-editor',
            name: 'wide',
            language: 'yaml',
            value: 'root:\n\tchild: 1\n',
            tabSize: 8,
            props: { 'data-testid': 'wide' },
          },
        ])
      )

      // WHEN: both editors have mounted
      await page.goto('/kit')
      const narrowLine = page.getByTestId('narrow').locator('.cm-line').nth(1)
      const wideLine = page.getByTestId('wide').locator('.cm-line').nth(1)
      await expect(narrowLine).toBeVisible()
      await expect(wideLine).toBeVisible()

      // THEN: the wider indent is WIDER. Measured rather than asserted against a
      // pixel constant, because the exact width depends on the monospace face
      // and would pin a font rather than a behaviour — what has to hold is that
      // the declared number reaches the rendering at all.
      //
      // ─── WHY A RANGE AND NOT THE LINE'S BOUNDING BOX ─────────────────────
      //
      // `.cm-line` is a block inside a `.cm-content` that flex-grows to fill
      // `.cm-scroller`, so its box is the EDITOR's width — 1237.77 for both
      // editors here, whatever the text inside it measures. A bounding-box
      // comparison is therefore unsatisfiable by any implementation, correct or
      // not. `scrollWidth` is no better; it floors at `clientWidth`.
      //
      // A Range over the line's contents measures the TEXT RUN, which is the
      // thing a reader actually sees get wider. It still pins no font: the two
      // numbers are compared against each other, never against a constant.
      const narrowWidth = await runWidth(narrowLine)
      const wideWidth = await runWidth(wideLine)

      // The child line is `\tchild: 1` in both, so the only thing that can
      // differ is how wide the leading tab draws.
      expect(narrowWidth, 'the narrow editor measured nothing').toBeGreaterThan(0)
      expect(
        wideWidth,
        'the tab drew the same width at 2 and at 8, so `tabSize` never reached the rendering'
      ).toBeGreaterThan(narrowWidth)
    }
  )
})

// ============================================================================
// The editor on the shadcn/ui anatomy (APP-DESIGN-SYSTEM-COMPONENT-CODE-EDITOR-009, -010)
//
// CodeMirror stays; its frame is shadcn/ui's Input Group, its text the mono
// face, its gutter muted, and the frame takes the field focus ring.
// ============================================================================

/** Colour roles: the `--color-*` theme variable first, the shadcn variable as fallback. */
const CODE_MUTED_FOREGROUND = ['--color-muted-foreground', '--muted-foreground'] as const
const CODE_RING = ['--color-ring', '--ring'] as const

/** A three-line YAML editor with its line numbers. */
const CONFIG_EDITOR = {
  type: 'code-editor',
  name: 'config',
  language: 'yaml',
  value: YAML_SOURCE,
  props: { 'data-testid': 'config' },
}

test.describe('US-DESIGN-SYSTEM-COMPONENT-TYPES-FORM-CONTROLS-CODE-EDITOR: the shadcn/ui anatomy', () => {
  test(
    "APP-DESIGN-SYSTEM-COMPONENT-CODE-EDITOR-009: should frame the editor as shadcn/ui's Input Group and write its line numbers in the muted foreground",
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A three-line YAML editor with its line numbers
      await startServerWithSchema(buildApp([CONFIG_EDITOR]))

      // WHEN: The page is opened and the editor has mounted
      await page.goto('/kit')
      await waitForIslandReady(page, '[data-island="code-editor"]')
      const editor = page.getByTestId('config')

      // THEN: one input group frames the CodeMirror editor
      const frame = editor.locator('[data-slot="input-group"]')
      await expect(frame).toHaveCount(1)
      await expect(frame.locator('.cm-editor')).toHaveCount(1)

      // AND: the line numbers are written in the muted foreground
      const lineNumber = frame.locator('.cm-gutters .cm-gutterElement').filter({ hasText: '3' })
      await expect(lineNumber).toBeVisible()
      await expectTokenBound(lineNumber, 'color', CODE_MUTED_FOREGROUND)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-CODE-EDITOR-010: should ring the frame in the ring colour while the editor has focus, and not before',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A three-line YAML editor, not yet focused
      await startServerWithSchema(buildApp([CONFIG_EDITOR]))
      await page.goto('/kit')
      await waitForIslandReady(page, '[data-island="code-editor"]')
      const editor = page.getByTestId('config')
      const frame = editor.locator('[data-slot="input-group"]')
      await expect(frame).toHaveCount(1)

      // THEN: at rest, the frame is not edged in the ring colour
      await expectTokenNotBound(frame, 'border-top-color', CODE_RING)

      // WHEN: the reader moves the caret into the source
      await editor.locator('.cm-content').focus()

      // THEN: the frame is ringed, and edged in the ring colour
      await expectBoxShadowDrawn(frame, true)
      await expectTokenBound(frame, 'border-top-color', CODE_RING)
    }
  )
})

// ============================================================================
// The read-only ground (APP-DESIGN-SYSTEM-COMPONENT-CODE-EDITOR-011)
//
// An EDITABLE editor's ground is the card (-007),
// and a READ-ONLY editor's ground is muted at half strength — shadcn's
// `bg-muted/50`, the surface a code block a reader copies from lies on. The
// colour is read on CodeMirror's own surface, `.cm-editor`, because that is what
// the reader sees: it fills the input-group frame, so a muted frame behind a
// card editor would never show. The expected value is resolved by a probe
// painted with the same expression, so the check follows the palette.
// ============================================================================

/** The colour `bg-muted/50` resolves to on this page, read from a probe element. */
const mutedHalf = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const probe = document.createElement('div')
    probe.style.backgroundColor = 'color-mix(in oklab, var(--muted) 50%, transparent)'
    document.body.append(probe)
    const colour = getComputedStyle(probe).backgroundColor
    probe.remove()
    return colour
  })

/** A read-only snippet and an editable editor, side by side. */
const READ_ONLY_AND_EDITABLE = [
  { ...CONFIG_EDITOR, readOnly: true, props: { 'data-testid': 'snippet' } },
  { ...CONFIG_EDITOR, name: 'draft', props: { 'data-testid': 'draft' } },
]

test.describe('US-DESIGN-SYSTEM-COMPONENT-TYPES-FORM-CONTROLS-CODE-EDITOR: the read-only ground', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-CODE-EDITOR-011: should lay a read-only editor on the muted ground at half strength, and keep an editable one on the card',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A read-only snippet beside an editable editor
      await startServerWithSchema(buildApp(READ_ONLY_AND_EDITABLE))

      // WHEN: The page is opened and both editors have mounted
      await page.goto('/kit')
      await waitForIslandReady(page, '[data-island="code-editor"]')
      const snippet = page.getByTestId('snippet').locator('.cm-editor')
      const draft = page.getByTestId('draft').locator('.cm-editor')
      await expect(snippet).toBeVisible()
      await expect(draft).toBeVisible()

      for (const dark of [false, true]) {
        await setDarkMode(page, dark)

        // THEN: The snippet lies on the muted ground at half strength, in this scheme
        const expected = await mutedHalf(page)
        await expect(snippet).toHaveCSS('background-color', expected)

        // AND: The editable editor beside it stays on the card (the control)
        await expectTokenBound(draft, 'background-color', ['--color-card', '--card'])
      }
    }
  )
})
