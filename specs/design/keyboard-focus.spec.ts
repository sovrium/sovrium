/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the keyboard focus indicator once a design restyles the
 * controls: the engine's ring leaves only for an outline someone can see, and
 * it shows the moment focus lands.
 *
 * Source story: docs/user-stories/as-developer/design/keyboard-focus.md
 *   → US-DESIGN-KEYBOARD-FOCUS
 */

/** Press Tab until `target` holds the focus, the keyboard path `:focus-visible` reads. */
const tabTo = async (on: Page, target: Locator): Promise<void> => {
  for (let press = 0; press < 12; press += 1) {
    if (await target.evaluate((element) => element === document.activeElement)) return
    await on.keyboard.press('Tab')
  }
  await expect(target).toBeFocused()
}

const reachPage = (
  name: string,
  path: string,
  components: readonly Readonly<Record<string, unknown>>[]
) => ({
  name,
  path,
  meta: { lang: 'en-US', title: name, description: `The ${name} page` },
  components,
})

/**
 * The shadow layers of an element that draw a ring: a spread above zero in a
 * colour that is not transparent, as `{ color, spread }`. A focus ring and its
 * offset band are such layers; a soft drop shadow (no spread) is not.
 */
const ringLayersOf = (
  locator: Locator
): Promise<readonly { readonly color: string; readonly spread: number }[]> =>
  locator.evaluate((element) => {
    const shadow = globalThis.getComputedStyle(element).boxShadow
    if (shadow === 'none') return []
    return shadow.split(/,(?![^(]*\))/).flatMap((layer) => {
      const color = /^\s*((?:rgba?|oklch|oklab|color|hsla?)\([^)]*\))/.exec(layer)?.[1] ?? ''
      const lengths = layer
        .slice(color.length + layer.indexOf(color))
        .trim()
        .split(/\s+/)
        .map((length) => Number.parseFloat(length))
      const spread = lengths[3] ?? 0
      const transparent = /\/\s*0\)$|,\s*0\)$/.test(color) || color === ''
      return spread > 0 && !transparent ? [{ color, spread }] : []
    })
  })

/**
 * Waits until a focused element shows a focus indicator someone can see: an
 * outline with a width, a style and a colour that is not see-through, or a
 * ring (a shadow layer with a spread, in a colour that is not transparent).
 */
const expectVisibleFocusIndicator = async (target: Locator, name: string): Promise<void> => {
  await expect
    .poll(
      async () => {
        const outline = await target.evaluate((element) => {
          const style = globalThis.getComputedStyle(element)
          const colour = style.outlineColor
          const seeThrough = colour === 'transparent' || /\/\s*0\)$|,\s*0\)$/.test(colour)
          return (
            style.outlineStyle !== 'none' &&
            Number.parseFloat(style.outlineWidth) > 0 &&
            !seeThrough
          )
        })
        return outline || (await ringLayersOf(target)).length > 0
      },
      { message: `${name} shows where focus is` }
    )
    .toBe(true)
}

test.describe('US-DESIGN-KEYBOARD-FOCUS: focus stays visible whatever the design says', () => {
  test(
    'APP-DESIGN-KEYBOARD-FOCUS-001: should show a keyboard user where focus is, whatever the design entry, keeping the engine’s focus ring when the outline an entry draws cannot be seen',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a brand kit whose design draws keyboard outlines nobody can
      // rely on: a button outline whose style a bare `outline-none` removes,
      // and a link outline in a transparent colour
      await startServerWithSchema({
        name: 'brand-kit',
        design: {
          components: {
            button: { parts: { root: 'outline-none focus-visible:outline-2' } },
            link: {
              parts: { root: 'focus-visible:outline-2 focus-visible:outline-transparent' },
            },
          },
        },
        pages: [
          reachPage('showcase', '/', [
            { type: 'button', children: ['Download the kit'] },
            { type: 'link', content: 'Brand guidelines', props: { href: '/guidelines' } },
          ]),
        ],
      })
      await page.goto('/')

      // WHEN: a keyboard user tabs to the button, then to the link
      // THEN: each shows where focus is, and the engine's focus ring still
      // marks it, since the outline cannot be counted on
      for (const [target, name] of [
        [page.getByRole('button', { name: 'Download the kit' }), 'the button'],
        [page.getByRole('link', { name: 'Brand guidelines' }), 'the link'],
      ] as const) {
        await tabTo(page, target)
        await expectVisibleFocusIndicator(target, name)
        await expect
          .poll(async () => (await ringLayersOf(target)).length, {
            message: `${name}'s focus ring`,
          })
          .toBeGreaterThan(0)
      }
    }
  )

  test(
    'APP-DESIGN-KEYBOARD-FOCUS-002: should show the full focus ring at once when a keyboard user reaches a button, a text input, a text area or a tab, with no fade-in',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an order form with a button, a text input, a text area and tabs
      await startServerWithSchema({
        name: 'order-form',
        pages: [
          reachPage('order', '/', [
            { type: 'button', children: ['Save draft'] },
            { type: 'input', props: { name: 'customer', placeholder: 'Ada Lovelace' } },
            { type: 'textarea', props: { name: 'notes', placeholder: 'Delivery notes' } },
            {
              type: 'tabs',
              defaultTab: 'lines',
              panels: [
                { id: 'lines', label: 'Lines', body: 'Twelve crates of apples' },
                { id: 'billing', label: 'Billing', body: 'Paid by transfer' },
              ],
            },
          ]),
        ],
      })
      await page.goto('/')

      // WHEN: a keyboard user tabs to each control in turn
      // THEN: the ring read at the moment focus lands is already the ring it
      // settles on: nothing fades in
      for (const [target, name] of [
        [page.getByRole('button', { name: 'Save draft' }), 'the button'],
        [page.getByPlaceholder('Ada Lovelace'), 'the text input'],
        [page.getByPlaceholder('Delivery notes'), 'the text area'],
        [page.getByRole('tab', { name: 'Lines' }), 'the tab'],
      ] as const) {
        await tabTo(page, target)
        const { atOnce, settled } = await target.evaluate((element) => {
          const first = globalThis.getComputedStyle(element).boxShadow
          for (const running of element.getAnimations()) running.finish()
          return { atOnce: first, settled: globalThis.getComputedStyle(element).boxShadow }
        })
        expect(settled, `${name} has a ring once settled`).not.toBe('none')
        expect(atOnce, `${name}'s ring at the moment focus lands`).toBe(settled)
      }
    }
  )
})

// ============================================================================
// REGRESSION TEST (@regression)
// Folds the two criteria: a design whose outlines cannot be seen, then an
// order form whose controls show their full ring at once. Two boots, one per
// criterion, since each reads a different app.
// ============================================================================

test(
  'APP-DESIGN-KEYBOARD-FOCUS-REGRESSION: a keyboard user tabs through controls whose design outlines cannot be seen, and through an order form, and always sees the full ring at once',
  { tag: ['@regression', '@domain:design'] },
  async ({ page, startServerWithSchema }) => {
    await test.step('APP-DESIGN-KEYBOARD-FOCUS-001: an outline nobody can rely on keeps the engine’s ring, so focus always shows', async () => {
      await startServerWithSchema(
        {
          name: 'brand-kit',
          design: {
            components: {
              button: { parts: { root: 'outline-none focus-visible:outline-2' } },
              link: {
                parts: { root: 'focus-visible:outline-2 focus-visible:outline-transparent' },
              },
            },
          },
          pages: [
            reachPage('showcase', '/', [
              { type: 'button', children: ['Download the kit'] },
              { type: 'link', content: 'Brand guidelines', props: { href: '/guidelines' } },
            ]),
          ],
        },
        { freshDatabase: true }
      )
      await page.goto('/')
      for (const [target, name] of [
        [page.getByRole('button', { name: 'Download the kit' }), 'the button'],
        [page.getByRole('link', { name: 'Brand guidelines' }), 'the link'],
      ] as const) {
        await tabTo(page, target)
        await expectVisibleFocusIndicator(target, name)
        await expect
          .poll(async () => (await ringLayersOf(target)).length, {
            message: `${name}'s focus ring`,
          })
          .toBeGreaterThan(0)
      }
    })

    await test.step('APP-DESIGN-KEYBOARD-FOCUS-002: a button, a text input, a text area and a tab show their full ring at once', async () => {
      await startServerWithSchema(
        {
          name: 'order-form',
          pages: [
            reachPage('order', '/', [
              { type: 'button', children: ['Save draft'] },
              { type: 'input', props: { name: 'customer', placeholder: 'Ada Lovelace' } },
              { type: 'textarea', props: { name: 'notes', placeholder: 'Delivery notes' } },
              {
                type: 'tabs',
                defaultTab: 'lines',
                panels: [
                  { id: 'lines', label: 'Lines', body: 'Twelve crates of apples' },
                  { id: 'billing', label: 'Billing', body: 'Paid by transfer' },
                ],
              },
            ]),
          ],
        },
        { freshDatabase: true }
      )
      await page.goto('/')
      for (const [target, name] of [
        [page.getByRole('button', { name: 'Save draft' }), 'the button'],
        [page.getByPlaceholder('Ada Lovelace'), 'the text input'],
        [page.getByPlaceholder('Delivery notes'), 'the text area'],
        [page.getByRole('tab', { name: 'Lines' }), 'the tab'],
      ] as const) {
        await tabTo(page, target)
        const { atOnce, settled } = await target.evaluate((element) => {
          const first = globalThis.getComputedStyle(element).boxShadow
          for (const running of element.getAnimations()) running.finish()
          return { atOnce: first, settled: globalThis.getComputedStyle(element).boxShadow }
        })
        expect(settled, `${name} has a ring once settled`).not.toBe('none')
        expect(atOnce, `${name}'s ring at the moment focus lands`).toBe(settled)
      }
    })
  }
)
