/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { expectTokenBound } from '@/specs/fixtures/token-contract'
import { setDarkMode } from '../../fixtures/theme'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the `kbd` component type
 *
 * User Story: US-DESIGN-SYSTEM-COMPONENT-TYPES-CONTENT-KBD
 *
 * Source: src/domain/models/app/pages/components/component-types/content/kbd.ts
 *
 * ─── WHAT THESE ASSERT, AND WHY NOT `toBeVisible()` ─────────────────────────
 *
 * A keycap is a claim about ELEMENTS and the ROLES they paint, so every
 * criterion below names one of the two. `expect(kbd).toBeVisible()` passes
 * against a renderer that joined the chord into a single box, printed the
 * separator as a third cap, or drew bare text — which are the three things this
 * type exists to get right.
 *
 * The look is shadcn/ui's key: a borderless chip on the muted ground with
 * muted ink. It is read through the token contract (the ground binds
 * `--color-muted`, the ink `--color-muted-foreground`), never through a colour
 * value, so an author's `design.colors.muted` keeps reaching every key.
 *
 * ─── THE APP IS INLINE ──────────────────────────────────────────────────────
 *
 * Each test declares the config it is about, rather than reaching into the
 * shared design-system reference app. A shortcut is three keys and a
 * separator; writing them at the call site is what lets the assertion below be
 * read against the declaration above it.
 */

const buildApp = (components: readonly unknown[]) => ({
  name: 'kit-kbd-app',
  pages: [
    {
      name: 'Kit',
      path: '/kit',
      meta: { lang: 'en-US', title: 'Kit', description: 'The kbd component type' },
      components,
    },
  ],
})

test.describe('US-DESIGN-SYSTEM-COMPONENT-TYPES-CONTENT-KBD: kbd', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-KBD-001: should draw one <kbd> cap per key of a chord',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A page declaring the command-palette chord
      await startServerWithSchema(
        buildApp([{ type: 'kbd', keys: ['⌘', 'K'], props: { 'data-testid': 'chord' } }])
      )

      // WHEN: The page is opened
      await page.goto('/kit')
      const chord = page.getByTestId('chord')

      // THEN: Two real <kbd> elements carry one key each — not one box holding
      // the joined string, which is what a naive renderer produces and what the
      // array shape exists to prevent
      await expect(chord.locator('kbd')).toHaveCount(2)
      await expect(chord.locator('kbd').nth(0)).toHaveText('⌘')
      await expect(chord.locator('kbd').nth(1)).toHaveText('K')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-KBD-002: should print the separator as text between the caps, never as a cap',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A two-key chord that declares how the keys combine
      await startServerWithSchema(
        buildApp([
          { type: 'kbd', keys: ['Ctrl', 'C'], separator: '+', props: { 'data-testid': 'chord' } },
        ])
      )

      // WHEN: The page is opened
      await page.goto('/kit')
      const chord = page.getByTestId('chord')

      // THEN: The `+` is readable in the chord …
      await expect(chord).toContainText('+')

      // … and is NOT a third keycap. This is the whole distinction the schema
      // draws between `keys` and `separator`, and the only assertion that can
      // tell the two renderings apart.
      await expect(chord.locator('kbd')).toHaveCount(2)
      await expect(chord.locator('kbd').nth(1)).toHaveText('C')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-KBD-003: should draw a single key as one cap with no separator text',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A one-key shortcut with no separator declared
      await startServerWithSchema(
        buildApp([{ type: 'kbd', keys: ['Esc'], props: { 'data-testid': 'single' } }])
      )

      // WHEN: The page is opened
      await page.goto('/kit')
      const single = page.getByTestId('single')

      // THEN: Exactly one cap, and its text is the key alone — no stray
      // joining character from a renderer that always interposes one
      await expect(single.locator('kbd')).toHaveCount(1)
      await expect(single).toHaveText('Esc')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-KBD-004: should draw each cap as a borderless chip on the muted ground with muted ink, in both schemes',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A single cap on an app with no design override at all
      await startServerWithSchema(
        buildApp([{ type: 'kbd', keys: ['Esc'], props: { 'data-testid': 'single' } }])
      )

      // WHEN: The page is opened in the light scheme
      await page.goto('/kit')
      await setDarkMode(page, false)
      const cap = page.getByTestId('single').locator('kbd')

      // THEN: The cap is a chip — its ground paints the muted role and its
      // ink the muted-foreground role, the quiet pair that says "press this"
      // rather than stating a tone the way a badge does
      await expectTokenBound(cap, 'background-color', ['--color-muted', '--muted'])
      await expectTokenBound(cap, 'color', ['--color-muted-foreground', '--muted-foreground'])

      // AND: No edge has a width — the chip is drawn by its ground alone
      await expect(cap).toHaveCSS('border-top-width', '0px')
      await expect(cap).toHaveCSS('border-bottom-width', '0px')

      // WHEN: The same page is switched to the dark scheme
      await setDarkMode(page, true)

      // THEN: The same roles still paint the cap — a key that loses its ground
      // in dark mode is bare text in dark mode
      await expectTokenBound(cap, 'background-color', ['--color-muted', '--muted'])
      await expectTokenBound(cap, 'color', ['--color-muted-foreground', '--muted-foreground'])
      await expect(cap).toHaveCSS('border-bottom-width', '0px')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-KBD-005: should name the chord kbd-group and each cap kbd, leaving the separator as text',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The copy shortcut, two keys joined by a declared separator
      await startServerWithSchema(
        buildApp([
          { type: 'kbd', keys: ['Ctrl', 'C'], separator: '+', props: { 'data-testid': 'chord' } },
        ])
      )

      // WHEN: The page is opened
      await page.goto('/kit')
      const chord = page.getByTestId('chord')

      // THEN: The chord is shadcn/ui's `kbd-group` …
      await expect(chord).toHaveAttribute('data-slot', 'kbd-group')

      // … each real <kbd> cap is a `kbd`, one per key, in order
      const caps = chord.locator('kbd[data-slot="kbd"]')
      await expect(caps).toHaveCount(2)
      await expect(caps.nth(0)).toHaveText('Ctrl')
      await expect(caps.nth(1)).toHaveText('C')

      // AND: The separator keeps its own part name and is NOT named a cap — a key and the text
      // between keys stay distinct
      const separator = chord.locator('[data-kbd-separator]')
      await expect(separator).toHaveText('+')
      await expect(separator).not.toHaveAttribute('data-slot', 'kbd')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-KBD-REGRESSION: an author documents a shortcut with kbd',
    { tag: ['@regression', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      await test.step('Setup: a page carrying a chord, a separated chord and a single key', async () => {
        await startServerWithSchema(
          buildApp([
            { type: 'kbd', keys: ['⌘', 'K'], props: { 'data-testid': 'chord' } },
            {
              type: 'kbd',
              keys: ['Ctrl', 'C'],
              separator: '+',
              props: { 'data-testid': 'separated' },
            },
            { type: 'kbd', keys: ['Esc'], props: { 'data-testid': 'single' } },
          ])
        )
        await page.goto('/kit')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-KBD-001: one cap per key', async () => {
        const chord = page.getByTestId('chord')
        await expect(chord.locator('kbd')).toHaveCount(2)
        await expect(chord.locator('kbd').nth(0)).toHaveText('⌘')
        await expect(chord.locator('kbd').nth(1)).toHaveText('K')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-KBD-002: the separator is text, not a cap', async () => {
        const separated = page.getByTestId('separated')
        await expect(separated).toContainText('+')
        await expect(separated.locator('kbd')).toHaveCount(2)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-KBD-003: a single key is one cap', async () => {
        const single = page.getByTestId('single')
        await expect(single.locator('kbd')).toHaveCount(1)
        await expect(single).toHaveText('Esc')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-KBD-004: a borderless muted chip, in both schemes', async () => {
        const cap = page.getByTestId('single').locator('kbd')
        for (const dark of [false, true]) {
          await setDarkMode(page, dark)
          await expectTokenBound(cap, 'background-color', ['--color-muted', '--muted'])
          await expectTokenBound(cap, 'color', ['--color-muted-foreground', '--muted-foreground'])
          await expect(cap).toHaveCSS('border-top-width', '0px')
          await expect(cap).toHaveCSS('border-bottom-width', '0px')
        }
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-KBD-005: the chord and its caps carry shadcn/ui names', async () => {
        const separated = page.getByTestId('separated')
        await expect(separated).toHaveAttribute('data-slot', 'kbd-group')
        await expect(separated.locator('kbd[data-slot="kbd"]')).toHaveCount(2)
        await expect(separated.locator('[data-kbd-separator]')).toHaveText('+')
        await expect(separated.locator('[data-kbd-separator]')).not.toHaveAttribute(
          'data-slot',
          'kbd'
        )
      })
    }
  )
})
