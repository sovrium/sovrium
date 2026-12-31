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
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the `rich-text-editor` component type
 *
 * User Story: US-DESIGN-SYSTEM-COMPONENT-TYPES-FORM-CONTROLS-RICH-TEXT-EDITOR
 *
 * Source: src/domain/models/app/pages/components/component-types/form-controls/rich-text-editor.ts
 *         src/presentation/islands/parts/rich-text-editor-field/
 *
 * ─── THE SAFETY CRITERION IS NOT A FORMALITY ────────────────────────────────
 *
 * `-003` asserts that the component carries no submit control: nothing it draws writes by itself,
 * which ADR-022 A3 clause 2 asks of anything drawn inside a preview frame and ADR-020 D3 of the
 * self-hosted product. The assertion is what keeps the type catalogable.
 *
 * ─── THE PART VOCABULARY IS THE FIELD EDITOR'S, PLUS ONE ───────────────────
 *
 * This type mounts the SAME editor the crud-form field mounts, so it inherits
 * that editor's handles rather than growing a parallel set: `.ProseMirror` is
 * Tiptap's own body, `[data-character-count]` is the counter the field editor
 * already emits, and the hidden input under `name` is the value contract.
 *
 * Each toolbar button carries `data-rte-action`: its `aria-label` is sentence text a rewording or
 * a translation moves — and `-002` asserts the ORDER of three of them, which no label-based
 * selector can do stably.
 *
 * ─── AND THE TOOLBAR IS A VOCABULARY, NOT A LIST ────────────────────────────
 *
 * `-002` reverses the declared order and asserts the buttons do NOT reverse.
 * The schema says buttons render in the engine's fixed order regardless of how
 * the config lists them; a test that declared them in engine order could not
 * tell that promise from a renderer that simply echoes the array.
 */

const buildApp = (components: readonly unknown[]) => ({
  name: 'kit-rich-text-editor-app',
  pages: [
    {
      name: 'Kit',
      path: '/kit',
      meta: { lang: 'en-US', title: 'Kit', description: 'The rich-text-editor component type' },
      components,
    },
  ],
})

/** What the schema promises when `toolbar` is omitted. */
/** Colour roles: the `--color-*` theme variable first, the shadcn variable as fallback. */
const FOREGROUND = ['--color-foreground', '--foreground'] as const
const ERROR_TONE = ['--color-error-fg', '--sv-error-fg'] as const

const DEFAULT_ACTIONS = ['bold', 'italic', 'heading', 'list', 'link', 'code-block']

/** The fixtures the shared criterion body below reads. */
type Fixtures = { readonly page: Page } & Pick<ServerFixtures, 'startServerWithSchema'>

/**
 * APP-DESIGN-SYSTEM-COMPONENT-RICH-TEXT-EDITOR-006, as one callable body: the @spec test below and
 * the regression both run it, so the two cannot drift apart.
 *
 * The `expect` PREFIX is load-bearing, not a naming preference. A factored criterion leaves no
 * literal `expect(` in the test body that calls it, and `check-progress`'s zero-assertion rule
 * reads the body statically — so a helper named otherwise would read as a test that asserts
 * nothing. The prefix is the same transitive-assertion convention the
 * `expect401Unauthorized`-style fixture helpers rely on.
 */
const expectEmphasisFollowsScheme = async ({ page, startServerWithSchema }: Fixtures) => {
  // GIVEN: An editor opening on a body that carries a bold run beside plain
  // prose, so the two can be compared against the same ground
  await startServerWithSchema(
    buildApp([
      {
        type: 'rich-text-editor',
        label: 'Notes',
        name: 'notes',
        value: '<p>Delivered <strong>on Tuesday</strong> to the Lyon site</p>',
        props: { 'data-testid': 'notes' },
      },
    ])
  )
  await page.goto('/kit')
  await waitForIslandReady(page, '[data-island="rich-text-editor"]')

  const body = page.getByTestId('notes').locator('.ProseMirror')
  const emphasis = body.locator('strong')

  // WHEN: The page is read in each scheme
  for (const dark of [false, true]) {
    await setDarkMode(page, dark)

    // THEN: Emphasis is the foreground role in this scheme, like every other
    // run of text: on a dark ground the bold run flips with the plain prose beside it
    await expectTokenBound(emphasis, 'color', FOREGROUND)

    // And it stays in the same register as the prose around it, which is what
    // "still emphasis" means: both read the same foreground role
    await expectTokenBound(body, 'color', FOREGROUND)
  }
}

test.describe('US-DESIGN-SYSTEM-COMPONENT-TYPES-FORM-CONTROLS-RICH-TEXT-EDITOR: rich-text-editor', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-RICH-TEXT-EDITOR-001: should offer the default six actions when no toolbar is declared',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: An editor declaring nothing about its toolbar
      await startServerWithSchema(
        buildApp([
          {
            type: 'rich-text-editor',
            label: 'Notes',
            name: 'notes',
            props: { 'data-testid': 'notes' },
          },
        ])
      )

      // WHEN: The page is opened and the editor has mounted
      await page.goto('/kit')
      await waitForIslandReady(page, '[data-island="rich-text-editor"]')
      const editor = page.getByTestId('notes')

      // THEN: Exactly the documented six, no more — a renderer that offered
      // everything would satisfy any "contains bold" check while making the
      // documented default a fiction
      await expect(editor.locator('[data-rte-action]')).toHaveCount(6)
      for (const action of DEFAULT_ACTIONS) {
        await expect(editor.locator(`[data-rte-action="${action}"]`)).toHaveCount(1)
      }
      await expect(editor.locator('[data-rte-action="table"]')).toHaveCount(0)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-RICH-TEXT-EDITOR-002: should render a declared toolbar in the engine’s order, not the config’s',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Three actions declared in REVERSE of the engine's own order
      await startServerWithSchema(
        buildApp([
          {
            type: 'rich-text-editor',
            label: 'Notes',
            name: 'notes',
            toolbar: ['link', 'italic', 'bold'],
            props: { 'data-testid': 'notes' },
          },
        ])
      )

      // WHEN: The page is opened and the editor has mounted
      await page.goto('/kit')
      await waitForIslandReady(page, '[data-island="rich-text-editor"]')
      const editor = page.getByTestId('notes')

      // THEN: Only those three exist …
      await expect(editor.locator('[data-rte-action]')).toHaveCount(3)

      // … and they are drawn bold, italic, link — the engine's order. Declaring
      // them backwards is what makes this an assertion about the promise rather
      // than about the array
      const order = await editor
        .locator('[data-rte-action]')
        .evaluateAll((els) => els.map((el) => el.getAttribute('data-rte-action')))
      expect(order).toEqual(['bold', 'italic', 'link'])
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-RICH-TEXT-EDITOR-003: should carry no submit control of any kind',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A bare editor on a page with nothing else on it
      await startServerWithSchema(
        buildApp([
          {
            type: 'rich-text-editor',
            label: 'Notes',
            name: 'notes',
            value: '<p>Rack shelf 1200 for the Lyon site.</p>',
            props: { 'data-testid': 'notes' },
          },
        ])
      )

      // WHEN: The page is opened and the editor has mounted
      await page.goto('/kit')
      await waitForIslandReady(page, '[data-island="rich-text-editor"]')
      const editor = page.getByTestId('notes')

      // THEN: No submit button, and no button offering to save or send (ADR-022 A3 clause 2)
      await expect(editor.locator('button[type="submit"]')).toHaveCount(0)
      await expect(editor.getByRole('button', { name: /save|submit|send|publish/i })).toHaveCount(0)

      // AND: It does not wrap itself in a form either, which would let a stray
      // Enter key post the page
      await expect(editor.locator('form')).toHaveCount(0)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-RICH-TEXT-EDITOR-004: should keep the submitted value in step with what is typed',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: An editor opening on stored HTML, under a declared field name
      await startServerWithSchema(
        buildApp([
          {
            type: 'rich-text-editor',
            label: 'Notes',
            name: 'notes',
            value: '<p>Rack shelf 1200</p>',
            props: { 'data-testid': 'notes' },
          },
        ])
      )

      // WHEN: The page is opened and the editor has mounted
      await page.goto('/kit')
      await waitForIslandReady(page, '[data-island="rich-text-editor"]')
      const editor = page.getByTestId('notes')
      const submitted = editor.locator('input[type="hidden"][name="notes"]')

      // THEN: The hidden value is the stored HTML before anything is typed —
      // so an enclosing form that posts immediately posts what the record had
      await expect(submitted).toHaveValue('<p>Rack shelf 1200</p>')

      // WHEN: The author appends to the body
      await editor.locator('.ProseMirror').click()
      await page.keyboard.press('End')
      await page.keyboard.type(' for the Lyon site')

      // THEN: The submitted value follows. Asserting the hidden input rather
      // than the visible body is the point: the body is Tiptap's, the input is
      // the contract with the form around it
      await expect(submitted).toHaveValue(/Lyon site/)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-RICH-TEXT-EDITOR-005: should draw the counter only when a limit is declared, and refuse keystrokes at it',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: One editor with a very small limit, and one with none
      await startServerWithSchema(
        buildApp([
          {
            type: 'rich-text-editor',
            label: 'Note',
            name: 'note',
            maxLength: 5,
            props: { 'data-testid': 'bounded' },
          },
          {
            type: 'rich-text-editor',
            label: 'Free',
            name: 'free',
            props: { 'data-testid': 'free' },
          },
        ])
      )

      // WHEN: The page is opened and the editors have mounted
      await page.goto('/kit')
      await waitForIslandReady(page, '[data-island="rich-text-editor"]')
      const bounded = page.getByTestId('bounded')

      // THEN: Only the bounded one counts — a counter with no limit counts up
      // to nothing, so its absence is the assertion
      await expect(bounded.locator('[data-character-count]')).toHaveText('0/5')
      await expect(page.getByTestId('free').locator('[data-character-count]')).toHaveCount(0)

      // WHEN: More than the limit is typed
      await bounded.locator('.ProseMirror').click()
      await page.keyboard.type('abcdefghij')

      // THEN: The count stops at the limit and the surplus never arrives
      await expect(bounded.locator('[data-character-count]')).toHaveText('5/5')
      await expect(bounded.locator('input[type="hidden"][name="note"]')).toHaveValue(
        /^<p>abcde<\/p>$/
      )
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-RICH-TEXT-EDITOR-006: should keep emphasis legible when the scheme flips',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: An editor opening on a bold run beside plain prose
      // WHEN: The page is read in the light scheme, then the dark one
      // THEN: The bold run moves with the scheme and sits in the same register as the prose
      //
      // The body lives in the helper above so the regression runs the same steps; the three lines
      // here are the summary the file's reader scans.
      await expectEmphasisFollowsScheme({ page, startServerWithSchema })
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-RICH-TEXT-EDITOR-REGRESSION: an author places a formatted-text control on a page',
    { tag: ['@regression', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      test.setTimeout(60_000)

      await test.step('Setup: a default editor and a narrowed, bounded one', async () => {
        await startServerWithSchema(
          buildApp([
            {
              type: 'rich-text-editor',
              label: 'Notes',
              name: 'notes',
              value: '<p>Rack shelf 1200</p>',
              props: { 'data-testid': 'notes' },
            },
            {
              type: 'rich-text-editor',
              label: 'Note',
              name: 'note',
              toolbar: ['link', 'italic', 'bold'],
              maxLength: 5,
              props: { 'data-testid': 'bounded' },
            },
          ])
        )
        await page.goto('/kit')
        await waitForIslandReady(page, '[data-island="rich-text-editor"]')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-RICH-TEXT-EDITOR-001: the default six', async () => {
        await expect(page.getByTestId('notes').locator('[data-rte-action]')).toHaveCount(6)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-RICH-TEXT-EDITOR-002: engine order, not config order', async () => {
        const order = await page
          .getByTestId('bounded')
          .locator('[data-rte-action]')
          .evaluateAll((els) => els.map((el) => el.getAttribute('data-rte-action')))
        expect(order).toEqual(['bold', 'italic', 'link'])
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-RICH-TEXT-EDITOR-003: no submit control', async () => {
        await expect(page.getByTestId('notes').locator('button[type="submit"]')).toHaveCount(0)
        await expect(page.getByTestId('notes').locator('form')).toHaveCount(0)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-RICH-TEXT-EDITOR-004: the hidden value tracks the body', async () => {
        const submitted = page.getByTestId('notes').locator('input[type="hidden"][name="notes"]')
        await expect(submitted).toHaveValue('<p>Rack shelf 1200</p>')
        await page.getByTestId('notes').locator('.ProseMirror').click()
        await page.keyboard.press('End')
        await page.keyboard.type(' for the Lyon site')
        await expect(submitted).toHaveValue(/Lyon site/)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-RICH-TEXT-EDITOR-005: the counter stops at the limit', async () => {
        const bounded = page.getByTestId('bounded')
        await bounded.locator('.ProseMirror').click()
        await page.keyboard.type('abcdefghij')
        await expect(bounded.locator('[data-character-count]')).toHaveText('5/5')
      })

      // ── Story: APP-DESIGN-SYSTEM-COMPONENT-RICH-TEXT-EDITOR-REGRESSION-2 ──
      {
        await test.step('APP-DESIGN-SYSTEM-COMPONENT-RICH-TEXT-EDITOR-REGRESSION-2: emphasis stays legible in both schemes — APP-DESIGN-SYSTEM-COMPONENT-RICH-TEXT-EDITOR-006: emphasis stays legible when the scheme flips', async () => {
          await expectEmphasisFollowsScheme({
            page,
            startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
          })
        })
      }

      // ── Story: APP-DESIGN-SYSTEM-COMPONENT-RICH-TEXT-EDITOR-REGRESSION-3 ──
      {
        const { editor } =
          await test.step('APP-DESIGN-SYSTEM-COMPONENT-RICH-TEXT-EDITOR-REGRESSION-3: a reader is prompted below the toolbar and reaches a block from the menu the prompt names', async () => {
            // GIVEN: consolidated configuration from the two @spec tests above
            await startServerWithSchema(
              buildApp([
                {
                  type: 'rich-text-editor',
                  label: 'Notes',
                  name: 'notes',
                  toolbar: DEFAULT_ACTIONS,
                  placeholder: 'Type / for blocks',
                  props: { 'data-testid': 'notes' },
                },
              ]),
              { freshDatabase: true }
            )
            await page.goto('/kit')
            await waitForIslandReady(page, '[data-island="rich-text-editor"]')
            const editor = page.getByTestId('notes')
            return { editor }
          })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-RICH-TEXT-EDITOR-009: the prompt sits under the toolbar', async () => {
          const [prompt, toolbar] = await Promise.all([
            editor.locator('[data-rich-text-placeholder]').boundingBox(),
            editor.locator('[data-rte-action="bold"]').boundingBox(),
          ])
          expect(
            (prompt?.y ?? 0) - ((toolbar?.y ?? 0) + (toolbar?.height ?? 0))
          ).toBeGreaterThanOrEqual(0)
        })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-RICH-TEXT-EDITOR-010: the menu the prompt names answers a click', async () => {
          const body = editor.locator('[contenteditable="true"]').first()
          await body.click()
          await page.keyboard.type('/')
          const menu = editor.locator('[data-slash-menu]')
          await expect(menu).toBeVisible()
          await menu.locator('[data-slash-menu-item="code-block"]').click()
          await expect(body.locator('pre')).toHaveCount(1)
        })
      }

      // ── Story: APP-DESIGN-SYSTEM-COMPONENT-RICH-TEXT-EDITOR-REGRESSION-4 ──
      {
        await test.step('APP-DESIGN-SYSTEM-COMPONENT-RICH-TEXT-EDITOR-REGRESSION-4: a capped editor explains its refusal, and a mounting editor says nothing about a duplicate extension — APP-DESIGN-SYSTEM-COMPONENT-RICH-TEXT-EDITOR-007: the character limit is signalled, not only enforced', async () => {
          await startServerWithSchema(
            buildApp([
              {
                type: 'rich-text-editor',
                name: 'notes',
                maxLength: 12,
                props: { 'data-testid': 'editor' },
              },
            ]),
            { freshDatabase: true }
          )
          await page.goto('/kit')

          const editor = page.getByTestId('editor')
          const body = editor.locator('[contenteditable="true"]').first()
          await expect(body).toBeVisible()

          await body.click()
          await page.keyboard.type('short')
          const counter = editor.locator('[data-character-count]').first()
          await expect(counter, 'the editor draws no character counter').toBeVisible()
          await expectTokenNotBound(counter, 'color', ERROR_TONE)

          await page.keyboard.type('1234567890')

          // Further keystrokes are refused.
          await expect(body).toHaveText(/^.{12}$/)

          // AND: the counter turns to the error role, so a reader who has stopped being able to
          // type is told why.
          await expectTokenBound(counter, 'color', ERROR_TONE, {
            message:
              'the counter kept its resting tone at the limit, so the refusal is unexplained',
          })
        })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-RICH-TEXT-EDITOR-008: the editor mounts without warning about a duplicate extension', async () => {
          // The listener goes on BEFORE the navigation, or the mount-time warning
          // this criterion is about has already been emitted unobserved.
          const warnings: string[] = []
          page.on('console', (message) => {
            if (message.type() === 'warning' || message.type() === 'error') {
              warnings.push(message.text())
            }
          })

          await startServerWithSchema(
            buildApp([
              {
                type: 'rich-text-editor',
                name: 'notes',
                // Declared rather than defaulted, so the control below addresses
                // a button this config definitely asked for.
                toolbar: ['bold', 'link'],
                props: { 'data-testid': 'editor' },
              },
            ])
          )
          await page.goto('/kit')
          await expect(
            page.getByTestId('editor').locator('[contenteditable="true"]').first()
          ).toBeVisible()

          const duplicates = warnings.filter((line) => /duplicate extension/i.test(line))
          expect(duplicates, `the editor warned on mount: ${duplicates.join(' | ')}`).toEqual([])

          // THE CONTROL: links must still WORK, whichever registration was
          // dropped. Removing the warning by removing the capability would
          // satisfy the assertion above and break the editor.
          await expect(
            page.getByTestId('editor').locator('[data-rte-action="link"]'),
            'the warning went away with the capability'
          ).toHaveCount(1)
        })
      }

      // ── The editor on the shadcn/ui anatomy (011 … 013) ──
      {
        await test.step('APP-DESIGN-SYSTEM-COMPONENT-RICH-TEXT-EDITOR-011: the frame is an input group, its toolbar an addon of toggles', async () => {
          await startServerWithSchema(buildApp([NOTES_EDITOR]))
          await page.goto('/kit')
          await waitForIslandReady(page, '[data-island="rich-text-editor"]')
          const frame = page.getByTestId('notes').locator('[data-slot="input-group"]').first()
          const toolbar = frame.locator('[data-slot="input-group-addon"][data-align="block-start"]')
          await expect(toolbar.locator('[data-slot="toggle"][data-rte-action]')).toHaveCount(6)
          await expect(page.getByText('Notes', { exact: true })).toHaveCount(1)
        })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-RICH-TEXT-EDITOR-012: a pressed action is muted', async () => {
          const editor = page.getByTestId('notes')
          await editor.locator('.ProseMirror').click()
          await editor.locator('[data-rte-action="bold"]').click()
          await expect(editor.locator('[data-rte-action="bold"]')).toHaveAttribute(
            'aria-pressed',
            'true'
          )
          await expectTokenBound(
            editor.locator('[data-rte-action="bold"]'),
            'background-color',
            RTE_MUTED
          )
        })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-RICH-TEXT-EDITOR-013: focus rings the frame', async () => {
          const frame = page.getByTestId('notes').locator('[data-slot="input-group"]').first()
          await page.getByTestId('notes').locator('.ProseMirror').focus()
          await expectBoxShadowDrawn(frame, true)
          await expectTokenBound(frame, 'border-top-color', RTE_RING)
        })
      }
    }
  )

  /**
   * `maxLength` keeps two promises at the limit: *"the counter turns to the error colour and
   * further keystrokes are refused."* The refusal without the signal would be an editor that
   * simply stops responding.
   *
   * ─── HOW A COLOUR IS ASSERTED WITHOUT A SNAPSHOT ──────────────────────────
   *
   * By token, not by value. Pinning a hex would pin the palette, so the criterion is that the
   * counter is
   * NOT in the error role below the limit and IS in it at the limit. That is
   * the whole of what "turns to the error colour" claims, and it survives any
   * retheme.
   */
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-RICH-TEXT-EDITOR-007: should signal the character limit, not only enforce it',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an editor capped at a length short enough to reach by typing
      await startServerWithSchema(
        buildApp([
          {
            type: 'rich-text-editor',
            name: 'notes',
            maxLength: 12,
            props: { 'data-testid': 'editor' },
          },
        ])
      )
      await page.goto('/kit')

      const editor = page.getByTestId('editor')
      const body = editor.locator('[contenteditable="true"]').first()
      await expect(body).toBeVisible()

      // WHEN: the reader is comfortably under the limit
      await body.click()
      await page.keyboard.type('short')
      const counter = editor.locator('[data-character-count]').first()
      await expect(counter, 'the editor draws no character counter').toBeVisible()
      // … where it is NOT in the error role
      await expectTokenNotBound(counter, 'color', ERROR_TONE)

      // AND: they type up to the cap
      await page.keyboard.type('1234567890')

      // THEN: Further keystrokes are refused, so the body holds exactly the cap and no more.
      await expect(body).toHaveText(/^.{12}$/)

      // AND: The counter turns to the error role, so a
      // reader who has stopped being able to type is told why. A token-contract
      // read rather than a literal, so a retheme cannot break this.
      await expectTokenBound(counter, 'color', ERROR_TONE, {
        message: 'the counter kept its resting tone at the limit, so the refusal is unexplained',
      })
    }
  )

  /**
   * The editor registers each Tiptap extension once.
   *
   * StarterKit ships a `link` and the island configures `@tiptap/extension-link`; registering both
   * would log `[tiptap warn]: Duplicate extension names found: ['link']` on every mount.
   *
   * A warning nobody clears is a warning nobody reads: an editor that cries wolf on every mount is
   * one whose NEXT warning — about something real — goes unnoticed. Which of the two `link`s is
   * registered is the implementation's call; the console has to be clean either way.
   */
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-RICH-TEXT-EDITOR-008: should mount without warning about a duplicate extension',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page carrying an editor, and a console we are watching
      const warnings: string[] = []
      page.on('console', (message) => {
        if (message.type() === 'warning' || message.type() === 'error') {
          warnings.push(message.text())
        }
      })

      await startServerWithSchema(
        buildApp([
          {
            type: 'rich-text-editor',
            name: 'notes',
            // The toolbar is declared rather than defaulted, so the control
            // below addresses a button this config definitely asked for.
            toolbar: ['bold', 'link'],
            props: { 'data-testid': 'editor' },
          },
        ])
      )

      // WHEN: the editor mounts
      await page.goto('/kit')
      await expect(
        page.getByTestId('editor').locator('[contenteditable="true"]').first()
      ).toBeVisible()

      // THEN: nothing was said about a duplicate extension
      const duplicates = warnings.filter((line) => /duplicate extension/i.test(line))
      expect(duplicates, `the editor warned on mount: ${duplicates.join(' | ')}`).toEqual([])

      // AND — THE CONTROL. Links must still WORK, whichever registration was
      // dropped. Removing the warning by removing the capability would satisfy
      // the assertion above and break the editor.
      await expect(
        page.getByTestId('editor').locator('[data-rte-action="link"]'),
        'the warning went away with the capability'
      ).toHaveCount(1)
    }
  )

  // ── The placeholder and the slash menu ──────────────────
  //
  // Twins of `ADMIN-DESIGN-SYSTEM-167` and `-168`: both mechanisms are in `src/presentation/`, so
  // they ship in every app and are asserted here on a plain page.

  // The placeholder starts inside the body box, below the toolbar, never on top of it: the frame's
  // own top-left corner is the toolbar's.
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-RICH-TEXT-EDITOR-009: prints its placeholder inside the editing area, not over its toolbar',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: An empty editor carrying a prompt
      await startServerWithSchema(
        buildApp([
          {
            type: 'rich-text-editor',
            label: 'Notes',
            name: 'notes',
            placeholder: 'Type / for blocks',
            props: { 'data-testid': 'notes' },
          },
        ])
      )
      await page.goto('/kit')
      await waitForIslandReady(page, '[data-island="rich-text-editor"]')

      // WHEN: the prompt and the toolbar it sits under are measured
      const editor = page.getByTestId('notes')
      const placeholder = editor.locator('[data-rich-text-placeholder]')
      const boldButton = editor.locator('[data-rte-action="bold"]')
      await expect(placeholder, 'the empty editor prints no placeholder').toBeVisible()
      await expect(boldButton, 'the editor draws no toolbar to sit under').toBeVisible()
      const [prompt, toolbar] = await Promise.all([
        placeholder.boundingBox(),
        boldButton.boundingBox(),
      ])

      // THEN: the prompt starts below the last toolbar control rather than on
      // top of it — a prompt that covers the buttons it is telling you about
      const gap =
        Math.round(((prompt?.y ?? 0) - ((toolbar?.y ?? 0) + (toolbar?.height ?? 0))) * 100) / 100
      expect(
        gap,
        `the placeholder starts ${String(-gap)} px above the toolbar's bottom edge, painting across it`
      ).toBeGreaterThanOrEqual(0)
    }
  )

  // The slash menu answers a click as it answers Enter: choosing `Code block` with the pointer
  // inserts one, as typing `/code` and pressing Enter does.
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-RICH-TEXT-EDITOR-010: inserts the block a reader picks out of the slash menu',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: An empty editor whose toolbar offers a code block
      await startServerWithSchema(
        buildApp([
          {
            type: 'rich-text-editor',
            label: 'Notes',
            name: 'notes',
            toolbar: DEFAULT_ACTIONS,
            placeholder: 'Type / for blocks',
            props: { 'data-testid': 'notes' },
          },
        ])
      )
      await page.goto('/kit')
      await waitForIslandReady(page, '[data-island="rich-text-editor"]')
      const editor = page.getByTestId('notes')
      const body = editor.locator('[contenteditable="true"]').first()
      await expect(body).toBeVisible()
      await expect(
        body.locator('pre'),
        'the editor already held a code block before anything was typed'
      ).toHaveCount(0)

      // WHEN: the reader types the slash that opens the menu and picks a block
      await body.click()
      await page.keyboard.type('/')
      const menu = editor.locator('[data-slash-menu]')
      await expect(menu, 'typing a slash opened no menu').toBeVisible()
      const entry = menu.locator('[data-slash-menu-item="code-block"]')
      await expect(entry, 'the menu offers no code block to pick').toBeVisible()
      await entry.click()

      // THEN: the block is in the document
      await expect(
        body.locator('pre'),
        'clicking "Code block" in the slash menu inserted no block'
      ).toHaveCount(1)

      // AND — THE MENU IS DONE. One that stays open after answering leaves the reader unsure
      // whether it answered at all.
      await expect(menu, 'the slash menu stayed open after it was answered').toBeHidden()
    }
  )
})

// ============================================================================
// The editor on the shadcn/ui anatomy (APP-DESIGN-SYSTEM-COMPONENT-RICH-TEXT-EDITOR-011 … -013)
//
// Tiptap stays; its frame is shadcn/ui's Input Group in its column form. The
// toolbar is an addon at the top of the group, made of ghost toggles with a
// glyph and a name each, separated into groups; the body takes the textarea's
// padding and its focus ring.
// ============================================================================

/** The muted surface a pressed toggle sits on. */
const RTE_MUTED = ['--color-muted', '--muted'] as const
/** The ring colour a focused field edges itself in. */
const RTE_RING = ['--color-ring', '--ring'] as const

/** One labelled editor on its default toolbar. */
const NOTES_EDITOR = {
  type: 'rich-text-editor',
  label: 'Notes',
  name: 'notes',
  props: { 'data-testid': 'notes' },
}

test.describe('US-DESIGN-SYSTEM-COMPONENT-TYPES-FORM-CONTROLS-RICH-TEXT-EDITOR: the shadcn/ui anatomy', () => {
  test(
    "APP-DESIGN-SYSTEM-COMPONENT-RICH-TEXT-EDITOR-011: should frame the editor as shadcn/ui's Input Group, its toolbar an addon of named ghost toggles parted by separators, under one label",
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: An editor labelled Notes, on its default toolbar
      await startServerWithSchema(buildApp([NOTES_EDITOR]))

      // WHEN: The page is opened and the editor has mounted
      await page.goto('/kit')
      await waitForIslandReady(page, '[data-island="rich-text-editor"]')
      const editor = page.getByTestId('notes')

      // THEN: The editor is framed by one input group
      const frame = editor.locator('[data-slot="input-group"]')
      await expect(frame).toHaveCount(1)

      // AND: its toolbar is an addon at the top, holding the six actions as
      // ghost toggles, each a glyph with a name
      const toolbar = frame.locator('[data-slot="input-group-addon"][data-align="block-start"]')
      const actions = toolbar.locator('[data-slot="toggle"][data-rte-action]')
      await expect(actions).toHaveCount(6)
      for (const action of DEFAULT_ACTIONS) {
        const toggle = toolbar.locator(`[data-rte-action="${action}"]`)
        await expect(toggle).toHaveAttribute('data-variant', 'ghost')
        await expect(toggle).toHaveAttribute('aria-label', /\S/)
        await expect(toggle.locator('svg')).toBeVisible()
      }

      // AND: separators part the groups of actions
      await expect.poll(() => toolbar.locator('[data-slot="separator"]').count()).toBeGreaterThan(0)

      // AND: the field is named once — one label, not one per render path
      await expect(page.getByText('Notes', { exact: true })).toHaveCount(1)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-RICH-TEXT-EDITOR-012: should mark a pressed action as pressed and paint it on the muted surface',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: An editor labelled Notes
      await startServerWithSchema(buildApp([NOTES_EDITOR]))
      await page.goto('/kit')
      await waitForIslandReady(page, '[data-island="rich-text-editor"]')
      const editor = page.getByTestId('notes')
      const bold = editor.locator('[data-rte-action="bold"]')
      const italic = editor.locator('[data-rte-action="italic"]')

      // WHEN: The reader places the caret in the body and turns bold on
      await editor.locator('.ProseMirror').click()
      await bold.click()

      // THEN: Bold is pressed and sits on the muted surface
      await expect(bold).toHaveAttribute('aria-pressed', 'true')
      await expectTokenBound(bold, 'background-color', RTE_MUTED)

      // AND: italic, not pressed, does not
      await expect(italic).toHaveAttribute('aria-pressed', 'false')
      await expectTokenNotBound(italic, 'background-color', RTE_MUTED)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-RICH-TEXT-EDITOR-013: should ring the frame in the ring colour while the body has focus, and not before',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: An editor labelled Notes, not yet focused
      await startServerWithSchema(buildApp([NOTES_EDITOR]))
      await page.goto('/kit')
      await waitForIslandReady(page, '[data-island="rich-text-editor"]')
      const editor = page.getByTestId('notes')
      const frame = editor.locator('[data-slot="input-group"]')
      await expect(frame).toHaveCount(1)

      // THEN: at rest, the frame is not edged in the ring colour
      await expectTokenNotBound(frame, 'border-top-color', RTE_RING)

      // WHEN: the reader tabs into the body
      await editor.locator('.ProseMirror').focus()

      // THEN: the frame is ringed, and the ring is the ring colour's
      await expectBoxShadowDrawn(frame, true)
      await expectTokenBound(frame, 'border-top-color', RTE_RING)
    }
  )
})
