/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/** A shop page over prices from 0 to 100, holding the given sliders. */
const shopApp = (components: readonly Record<string, unknown>[]) => ({
  name: 'price-filter',
  pages: [
    {
      id: '1',
      name: 'shop',
      path: '/shop',
      meta: { lang: 'en-US', title: 'Shop', description: 'Filter the catalogue' },
      components,
    },
  ],
})

/** A one-thumb budget slider from 0 to 100 at 40, publishing as given. */
const budget = (publishes: Record<string, unknown>) => ({
  type: 'slider',
  props: { id: 'budget', label: 'Budget' },
  min: 0,
  max: 100,
  defaultValue: 40,
  publishes,
})

/** A price slider from 0 to 100 starting on the band 20 to 80. */
const priceBand = (extra: Record<string, unknown> = {}) => ({
  type: 'slider',
  props: { id: 'price', label: 'Price', name: 'price' },
  min: 0,
  max: 100,
  defaultValue: [20, 80],
  ...extra,
})

/**
 * E2E Tests for Slider Component
 *
 */

test.describe('US-PAGES-FORM-CONTROLS-010: Slider Component', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-SLIDER-001: type: slider renders a draggable range input',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a basic slider component
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'settings',
            path: '/settings',
            components: [
              {
                type: 'slider',
                props: { id: 'volume-slider', label: 'Volume' },
                min: 0,
                max: 100,
                defaultValue: 50,
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the page
      await page.goto('/settings')

      // THEN: the slider is rendered with the correct role and default value
      const slider = page.getByRole('slider', { name: 'Volume' })
      await expect(slider).toBeVisible()
      await expect(slider).toHaveAttribute('aria-valuemin', '0')
      await expect(slider).toHaveAttribute('aria-valuemax', '100')
      await expect(slider).toHaveAttribute('aria-valuenow', '50')
    }
  )

  test(
    'APP-PAGES-SLIDER-002: step configuration constrains slider increments',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a slider with step: 25
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'settings',
            path: '/settings',
            components: [
              {
                type: 'slider',
                props: { id: 'brightness-slider', label: 'Brightness' },
                min: 0,
                max: 100,
                step: 25,
                defaultValue: 50,
              },
            ],
          },
        ],
      })
      await page.goto('/settings')

      // WHEN: user presses the right arrow key on the slider
      const slider = page.getByRole('slider', { name: 'Brightness' })
      await slider.focus()
      await page.keyboard.press('ArrowRight')

      // THEN: the value increments by the step amount (50 → 75)
      await expect(slider).toHaveAttribute('aria-valuenow', '75')
    }
  )

  test(
    'APP-PAGES-SLIDER-003: showValue: true displays the current value as a label',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a slider with showValue enabled
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'settings',
            path: '/settings',
            components: [
              {
                type: 'slider',
                props: { id: 'opacity-slider', label: 'Opacity' },
                min: 0,
                max: 100,
                defaultValue: 75,
                showValue: true,
              },
            ],
          },
        ],
      })

      // WHEN: navigating to the settings page with a value-displaying slider
      await page.goto('/settings')

      // THEN: the current value is displayed as visible text near the slider
      await expect(page.getByRole('slider', { name: 'Opacity' })).toBeVisible()
      await expect(page.getByText('75')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-SLIDER-004: disabled slider cannot be adjusted by user interaction',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a disabled slider
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'settings',
            path: '/settings',
            components: [
              {
                type: 'slider',
                props: { id: 'locked-slider', label: 'Locked Control', disabled: true },
                min: 0,
                max: 100,
                defaultValue: 30,
              },
            ],
          },
        ],
      })
      // WHEN: navigating to the settings page with a disabled slider
      await page.goto('/settings')

      // THEN: the slider is visible but disabled
      const slider = page.getByRole('slider', { name: 'Locked Control' })
      await expect(slider).toBeVisible()
      await expect(slider).toBeDisabled()
    }
  )

  // APP-PAGES-SLIDER-005 — a slider never draws a fill of negative width
  //
  // A slider takes ONE number. A pair that reaches it anyway, through the
  // open `props` record, must not be handed to a one-thumb slider as-is, which would draw a fill of
  // negative width running past the track. The slider starts at the pair's first number and draws
  // the fill it would draw for that number.
  test(
    'APP-PAGES-SLIDER-005: a slider whose default arrives as a pair starts at its first number and draws a visible fill of non-negative width, as a slider given that number does',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a price filter with a slider given 30, and one whose default
      // arrives as the pair [20, 60] through its props
      await startServerWithSchema({
        name: 'price-filter',
        pages: [
          {
            id: '1',
            name: 'shop',
            path: '/shop',
            components: [
              {
                type: 'slider',
                props: { id: 'budget', label: 'Budget', name: 'budget' },
                min: 0,
                max: 100,
                defaultValue: 30,
                showValue: true,
              },
              {
                type: 'slider',
                props: { id: 'price', label: 'Price', name: 'price', defaultValue: [20, 60] },
                min: 0,
                max: 100,
                showValue: true,
              },
            ],
          },
        ],
      })

      // WHEN: the page has loaded
      await page.goto('/shop')
      const budget = page.getByRole('slider', { name: 'Budget' })
      const price = page.getByRole('slider', { name: 'Price' })

      // THEN (the control): the slider given 30 sits at 30
      await expect(budget).toHaveAttribute('aria-valuenow', '30')

      // AND: the slider given the pair has one thumb, at the pair's first number
      await expect(price).toHaveCount(1)
      await expect(price).toHaveAttribute('aria-valuenow', '20')

      // AND: its fill is drawn, from the track's start to the thumb, with a
      // width that is never negative
      const fill = await page
        .locator('[data-component-type="slider"]')
        .filter({ has: price })
        .locator('[data-slot="slider-range"]')
        .evaluate((element) => {
          const style = getComputedStyle(element)
          const track = element.parentElement?.getBoundingClientRect()
          return {
            visibility: style.visibility,
            declaredWidth: style.getPropertyValue('--relative-size').trim(),
            width: element.getBoundingClientRect().width,
            trackWidth: track?.width ?? 0,
          }
        })
      expect(fill.visibility).toBe('visible')
      expect(fill.declaredWidth.startsWith('-')).toBe(false)
      expect(fill.trackWidth).toBeGreaterThan(0)
      expect(fill.width / fill.trackWidth).toBeGreaterThan(0.1)
      expect(fill.width / fill.trackWidth).toBeLessThan(0.3)
    }
  )

  // Before its script loads, the served slider is all a reader sees. Its fill, its thumb and a
  // default outside its range must already read as the mounted control's, or the control jumps when
  // the script mounts it.
  test(
    'APP-PAGES-SLIDER-006: before its script loads a slider is drawn at its value, a default outside its range at the nearest end, and nothing moves when the script loads',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, browser }) => {
      // GIVEN: a discount slider at 20 on 0–100, and a deposit slider whose
      // default of 150 lies past its 100 end
      await startServerWithSchema({
        name: 'checkout-settings',
        pages: [
          {
            id: '1',
            name: 'checkout',
            path: '/checkout',
            components: [
              {
                type: 'slider',
                props: { id: 'discount', label: 'Discount', 'data-testid': 'discount' },
                min: 0,
                max: 100,
                defaultValue: 20,
              },
              {
                type: 'slider',
                props: { id: 'deposit', label: 'Deposit', 'data-testid': 'deposit' },
                min: 0,
                max: 100,
                defaultValue: 150,
              },
            ],
          },
        ],
      })
      await page.goto('/checkout')
      const origin = new URL(page.url()).origin

      // WHEN: the page is read as the server sent it, before any script runs
      const served = await browser.newContext({ javaScriptEnabled: false })
      const servedPage = await served.newPage()
      await servedPage.goto(`${origin}/checkout`)
      const servedDiscount = await sliderGeometry(servedPage, 0)
      const servedDeposit = await sliderGeometry(servedPage, 1)
      await served.close()

      // THEN: the discount's fill reaches a fifth of its track, and the
      // deposit's fills it whole, its thumb at the end
      expect(servedDiscount.fill).toBeGreaterThan(0.15)
      expect(servedDiscount.fill).toBeLessThan(0.25)
      expect(servedDeposit.fill).toBeGreaterThan(0.95)
      expect(servedDeposit.thumb).toBeGreaterThan(servedDiscount.thumb)

      // WHEN: the scripts have mounted both sliders
      await expect(page.getByRole('slider', { name: 'Discount' })).toHaveAttribute(
        'aria-valuenow',
        '20'
      )
      await expect(page.getByRole('slider', { name: 'Deposit' })).toHaveAttribute(
        'aria-valuenow',
        '100'
      )

      // THEN: neither the fill nor the thumb has moved
      const mountedDiscount = await sliderGeometry(page, 0)
      const mountedDeposit = await sliderGeometry(page, 1)
      expect(Math.abs(mountedDiscount.fill - servedDiscount.fill)).toBeLessThan(0.02)
      expect(Math.abs(mountedDiscount.thumb - servedDiscount.thumb)).toBeLessThan(0.02)
      expect(Math.abs(mountedDeposit.fill - servedDeposit.fill)).toBeLessThan(0.02)
      expect(Math.abs(mountedDeposit.thumb - servedDeposit.thumb)).toBeLessThan(0.02)
    }
  )

  // ── A range slider: two thumbs, one pair ─────────────────────────
  //
  // A range needs a submitted shape, an order rule and a `publishes` meaning of its own (DEC-1809).
  // The pair `[low, high]` as `defaultValue` is that statement: two thumbs that never cross, each
  // named for its end, both ends submitted under the slider's name, low first, and the range
  // publisher.

  test(
    'APP-PAGES-SLIDER-007: a slider whose defaultValue is a pair draws two thumbs at its ends, each named for its end, with the fill between them',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a shop whose price filter starts on the band 20 to 80
      await startServerWithSchema(shopApp([priceBand()]))

      // WHEN: the shopper opens the catalogue
      await page.goto('/shop')
      const thumbs = page.locator('[data-component-type="slider"]').getByRole('slider')

      // THEN: two thumbs, the low one at 20 and the high one at 80
      await expect(thumbs).toHaveCount(2)
      await expect(thumbs.nth(0)).toHaveAttribute('aria-valuenow', '20')
      await expect(thumbs.nth(1)).toHaveAttribute('aria-valuenow', '80')

      // AND: each is named by the slider's label and the end it holds, so a
      // screen-reader user knows which of the two she is moving
      await expect(thumbs.nth(0)).toHaveAccessibleName(/Price.*minimum|minimum.*Price/i)
      await expect(thumbs.nth(1)).toHaveAccessibleName(/Price.*maximum|maximum.*Price/i)

      // AND: the fill runs from the low thumb to the high one, not from the
      // track's start
      const slider = page.locator('[data-component-type="slider"]')
      const track = await slider.locator('[data-slot="slider-track"]').boundingBox()
      const fill = await slider.locator('[data-slot="slider-range"]').boundingBox()
      expect(track).not.toBeNull()
      expect(fill).not.toBeNull()
      const start = (fill!.x - track!.x) / track!.width
      const end = (fill!.x + fill!.width - track!.x) / track!.width
      expect(start).toBeGreaterThan(0.12)
      expect(start).toBeLessThan(0.28)
      expect(end).toBeGreaterThan(0.72)
      expect(end).toBeLessThan(0.88)
    }
  )

  test(
    'APP-PAGES-SLIDER-008: the two thumbs of a range slider never cross: each stops at the other when moved past it from the keyboard',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the price band 20 to 80
      await startServerWithSchema(shopApp([priceBand()]))
      await page.goto('/shop')
      const thumbs = page.locator('[data-component-type="slider"]').getByRole('slider')
      await expect(thumbs).toHaveCount(2)

      // WHEN: the shopper focuses the low thumb and presses End
      await thumbs.nth(0).focus()
      await page.keyboard.press('End')

      // THEN: the low thumb stops at the high one's 80, and the high one has not moved
      await expect(thumbs.nth(0)).toHaveAttribute('aria-valuenow', '80')
      await expect(thumbs.nth(1)).toHaveAttribute('aria-valuenow', '80')

      // WHEN: she moves the high thumb with Home
      await thumbs.nth(1).focus()
      await page.keyboard.press('Home')

      // THEN: it stops at the low thumb's value, never below it
      await expect(thumbs.nth(1)).toHaveAttribute('aria-valuenow', '80')
      await expect(thumbs.nth(0)).toHaveAttribute('aria-valuenow', '80')
    }
  )

  test(
    'APP-PAGES-SLIDER-009: a slider named through props writes its value into a form field of that name, and the field follows the reader',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a satisfaction survey whose score slider is named `score`, as
      // the manual's example writes it
      await startServerWithSchema(
        shopApp([
          {
            type: 'slider',
            props: { id: 'score', label: 'Score', name: 'score' },
            min: 0,
            max: 10,
            defaultValue: 7,
          },
        ])
      )

      // WHEN: the page has loaded
      await page.goto('/shop')
      const slider = page.getByRole('slider', { name: 'Score' })
      await expect(slider).toHaveAttribute('aria-valuenow', '7')

      // THEN: one field named `score` carries 7
      const field = page.locator('[data-component-type="slider"] input[name="score"]')
      await expect(field).toHaveCount(1)
      await expect(field).toHaveValue('7')

      // WHEN: the respondent moves the slider up one step
      await slider.focus()
      await page.keyboard.press('ArrowRight')

      // THEN: the field carries 8
      await expect(slider).toHaveAttribute('aria-valuenow', '8')
      await expect(field).toHaveValue('8')
    }
  )

  test(
    'APP-PAGES-SLIDER-010: a named range slider writes both ends under its name, low first, and both follow the reader',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the price band 20 to 80, named `price`
      await startServerWithSchema(shopApp([priceBand()]))
      await page.goto('/shop')
      const thumbs = page.locator('[data-component-type="slider"]').getByRole('slider')
      await expect(thumbs).toHaveCount(2)

      // THEN: two fields named `price`, the low end first
      const fields = page.locator('[data-component-type="slider"] input[name="price"]')
      await expect(fields).toHaveCount(2)
      await expect(fields.nth(0)).toHaveValue('20')
      await expect(fields.nth(1)).toHaveValue('80')

      // WHEN: the shopper raises the low end by one step
      await thumbs.nth(0).focus()
      await page.keyboard.press('ArrowRight')

      // THEN: the first field follows, and the second keeps 80
      await expect(fields.nth(0)).toHaveValue('21')
      await expect(fields.nth(1)).toHaveValue('80')
    }
  )

  test(
    'APP-PAGES-SLIDER-011: a pair whose low end is above its high end, or a range slider given a one-value publisher, is refused when the config is read, naming the key',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a band written backwards, from 80 down to 20
      // WHEN: the server reads the config
      // THEN: it is refused, naming defaultValue
      await expect(
        startServerWithSchema(shopApp([priceBand({ defaultValue: [80, 20] })]))
      ).rejects.toThrow(/defaultValue/)

      // GIVEN: a band publishing one condition, which would keep only one end
      // WHEN: the server reads the config
      // THEN: it is refused, naming publishes
      await expect(
        startServerWithSchema(
          shopApp([
            priceBand({ publishes: { bindTo: 'products', field: 'price', operator: 'lte' } }),
          ])
        )
      ).rejects.toThrow(/publishes/)

      // AND (the control): the same band in order, with the range publisher, is accepted
      await startServerWithSchema({
        ...shopApp([priceBand({ publishes: { bindTo: 'products', field: 'price' } })]),
        tables: [
          {
            id: 1,
            name: 'products',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'price', type: 'decimal' },
            ],
          },
        ],
      })
    }
  )

  // ── The range slider (DEC-1841 Amendment 1) ─────────────────

  test(
    'APP-PAGES-SLIDER-012: a one-thumb slider given the range publisher is refused when the config is read, naming publishes',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a budget slider of one thumb publishing `{ bindTo, field }`, the
      // form that needs two ends
      const config = {
        ...shopApp([
          {
            type: 'slider',
            props: { id: 'budget', label: 'Budget' },
            min: 0,
            max: 100,
            defaultValue: 40,
            publishes: { bindTo: 'products', field: 'price' },
          },
        ]),
        tables: [
          {
            id: 1,
            name: 'products',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'price', type: 'decimal' },
            ],
          },
        ],
      }

      // WHEN: the server reads the config
      // THEN: it is refused, naming publishes
      await expect(startServerWithSchema(config)).rejects.toThrow(/publishes/)

      // AND (the control): the same slider publishing one condition is accepted
      await startServerWithSchema({
        ...config,
        pages: shopApp([
          {
            type: 'slider',
            props: { id: 'budget', label: 'Budget' },
            min: 0,
            max: 100,
            defaultValue: 40,
            publishes: { bindTo: 'products', field: 'price', operator: 'lte' },
          },
        ]).pages,
      })
    }
  )

  test(
    'APP-PAGES-SLIDER-013: a named slider with no default submits the same value before and after its script loads, at the start of its range',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, browser }) => {
      // GIVEN: a deposit slider from 60 to 100 percent, named, with no default
      await startServerWithSchema(
        shopApp([
          {
            type: 'slider',
            props: { id: 'deposit', label: 'Deposit', name: 'deposit' },
            min: 60,
            max: 100,
          },
        ])
      )
      await page.goto('/shop')

      // WHEN: a browser that runs no script opens the page
      const noScript = await browser.newContext({
        baseURL: new URL(page.url()).origin,
        javaScriptEnabled: false,
      })
      try {
        const still = await noScript.newPage()
        await still.goto('/shop')

        // THEN: the served slider submits 60, the start of its range
        await expect(still.locator('input[name="deposit"]')).toHaveCount(1)
        await expect(still.locator('input[name="deposit"]')).toHaveValue('60')
      } finally {
        await noScript.close()
      }

      // AND: once mounted, its thumb sits at 60 and it still submits 60
      const slider = page.getByRole('slider', { name: 'Deposit' })
      await expect(slider).toHaveAttribute('aria-valuenow', '60')
      const field = page.locator('[data-component-type="slider"] input[name="deposit"]')
      await expect(field).toHaveCount(1)
      await expect(field).toHaveValue('60')
    }
  )

  test(
    'APP-PAGES-SLIDER-014: on a French page each thumb of a range is named in French for its end, and its spoken value is the number alone',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a French catalogue whose price band runs from 20 to 80
      await startServerWithSchema({
        name: 'catalogue',
        languages: {
          default: 'fr',
          supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' }],
        },
        pages: [
          {
            id: '1',
            name: 'boutique',
            path: '/boutique',
            meta: { lang: 'fr-FR', title: 'Boutique', description: 'Le catalogue' },
            components: [priceBand({ props: { id: 'prix', label: 'Prix', name: 'prix' } })],
          },
        ],
      })

      // WHEN: the shopper opens the catalogue
      await page.goto('/boutique')
      const thumbs = page.locator('[data-component-type="slider"]').getByRole('slider')
      await expect(thumbs).toHaveCount(2)

      // THEN: each thumb is named by the label and its end, in French
      await expect(thumbs.nth(0)).toHaveAccessibleName('Prix, minimum')
      await expect(thumbs.nth(1)).toHaveAccessibleName('Prix, maximum')

      // AND: what a screen reader speaks as its value is the number, with no English words
      for (const [index, value] of ['20', '80'].entries()) {
        const spoken = await thumbs
          .nth(index)
          .evaluate(
            (node) => node.getAttribute('aria-valuetext') ?? node.getAttribute('aria-valuenow')
          )
        expect(spoken).toBe(value)
      }
    }
  )

  test(
    "APP-PAGES-SLIDER-015: each thumb of a range states the bounds it can reach: the low one up to the high one's value, the high one down to the low one's",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the price band 20 to 80, on a scale from 0 to 100
      await startServerWithSchema(shopApp([priceBand()]))
      await page.goto('/shop')
      const thumbs = page.locator('[data-component-type="slider"]').getByRole('slider')
      await expect(thumbs).toHaveCount(2)

      // THEN: the low thumb reaches from 0 to 80, the high one from 20 to 100
      await expect(thumbs.nth(0)).toHaveAttribute('aria-valuemin', '0')
      await expect(thumbs.nth(0)).toHaveAttribute('aria-valuemax', '80')
      await expect(thumbs.nth(1)).toHaveAttribute('aria-valuemin', '20')
      await expect(thumbs.nth(1)).toHaveAttribute('aria-valuemax', '100')

      // WHEN: the shopper raises the low end one step, to 21
      await thumbs.nth(0).focus()
      await page.keyboard.press('ArrowRight')

      // THEN: the high thumb reaches down to 21
      await expect(thumbs.nth(0)).toHaveAttribute('aria-valuenow', '21')
      await expect(thumbs.nth(1)).toHaveAttribute('aria-valuemin', '21')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-SLIDER-REGRESSION: user can interact with slider in all configurations',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page, browser }) => {
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'settings',
            path: '/settings',
            components: [
              {
                type: 'slider',
                props: { id: 'volume', label: 'Volume' },
                min: 0,
                max: 100,
                step: 25,
                defaultValue: 50,
                showValue: true,
              },
              {
                type: 'slider',
                props: { id: 'locked', label: 'Locked', disabled: true },
                min: 0,
                max: 100,
                defaultValue: 30,
              },
            ],
          },
        ],
      })
      await page.goto('/settings')

      await test.step('APP-PAGES-SLIDER-001: renders slider with default value', async () => {
        const slider = page.getByRole('slider', { name: 'Volume' })
        await expect(slider).toBeVisible()
        await expect(slider).toHaveAttribute('aria-valuenow', '50')
      })

      await test.step('APP-PAGES-SLIDER-002: step constrains increments', async () => {
        const slider = page.getByRole('slider', { name: 'Volume' })
        await slider.focus()
        await page.keyboard.press('ArrowRight')
        await expect(slider).toHaveAttribute('aria-valuenow', '75')
      })

      await test.step('APP-PAGES-SLIDER-003: showValue displays current value', async () => {
        await expect(page.getByText('75')).toBeVisible()
      })

      await test.step('APP-PAGES-SLIDER-004: disabled slider is non-interactive', async () => {
        await expect(page.getByRole('slider', { name: 'Locked' })).toBeDisabled()
      })

      await test.step('APP-PAGES-SLIDER-005: a default arriving as a pair starts at its first number with a visible fill', async () => {
        await startServerWithSchema({
          name: 'price-filter',
          pages: [
            {
              id: '1',
              name: 'shop',
              path: '/shop',
              components: [
                {
                  type: 'slider',
                  props: { id: 'price', label: 'Price', name: 'price', defaultValue: [20, 60] },
                  min: 0,
                  max: 100,
                  showValue: true,
                },
              ],
            },
          ],
        })
        await page.goto('/shop')
        const price = page.getByRole('slider', { name: 'Price' })
        await expect(price).toHaveCount(1)
        await expect(price).toHaveAttribute('aria-valuenow', '20')
        const fill = await page
          .locator('[data-component-type="slider"]')
          .filter({ has: price })
          .locator('[data-slot="slider-range"]')
          .evaluate((element) => {
            const track = element.parentElement?.getBoundingClientRect()
            return {
              visibility: getComputedStyle(element).visibility,
              declaredWidth: getComputedStyle(element).getPropertyValue('--relative-size').trim(),
              ratio: element.getBoundingClientRect().width / (track?.width ?? 1),
            }
          })
        expect(fill.visibility).toBe('visible')
        expect(fill.declaredWidth.startsWith('-')).toBe(false)
        expect(fill.ratio).toBeGreaterThan(0.1)
        expect(fill.ratio).toBeLessThan(0.3)
      })

      await test.step('APP-PAGES-SLIDER-006: the served slider stands at its value, a default past its range at the end, and nothing moves on mount', async () => {
        await startServerWithSchema({
          name: 'checkout-settings',
          pages: [
            {
              id: '1',
              name: 'checkout',
              path: '/checkout',
              components: [
                {
                  type: 'slider',
                  props: { id: 'discount', label: 'Discount', 'data-testid': 'discount' },
                  min: 0,
                  max: 100,
                  defaultValue: 20,
                },
                {
                  type: 'slider',
                  props: { id: 'deposit', label: 'Deposit', 'data-testid': 'deposit' },
                  min: 0,
                  max: 100,
                  defaultValue: 150,
                },
              ],
            },
          ],
        })
        await page.goto('/checkout')
        const served = await browser.newContext({ javaScriptEnabled: false })
        const servedPage = await served.newPage()
        await servedPage.goto(`${new URL(page.url()).origin}/checkout`)
        const servedDiscount = await sliderGeometry(servedPage, 0)
        const servedDeposit = await sliderGeometry(servedPage, 1)
        await served.close()
        expect(servedDiscount.fill).toBeGreaterThan(0.15)
        expect(servedDiscount.fill).toBeLessThan(0.25)
        expect(servedDeposit.fill).toBeGreaterThan(0.95)
        expect(servedDeposit.thumb).toBeGreaterThan(servedDiscount.thumb)
        await expect(page.getByRole('slider', { name: 'Discount' })).toHaveAttribute(
          'aria-valuenow',
          '20'
        )
        await expect(page.getByRole('slider', { name: 'Deposit' })).toHaveAttribute(
          'aria-valuenow',
          '100'
        )
        const mountedDiscount = await sliderGeometry(page, 0)
        const mountedDeposit = await sliderGeometry(page, 1)
        expect(Math.abs(mountedDiscount.fill - servedDiscount.fill)).toBeLessThan(0.02)
        expect(Math.abs(mountedDiscount.thumb - servedDiscount.thumb)).toBeLessThan(0.02)
        expect(Math.abs(mountedDeposit.fill - servedDeposit.fill)).toBeLessThan(0.02)
        expect(Math.abs(mountedDeposit.thumb - servedDeposit.thumb)).toBeLessThan(0.02)
      })

      await test.step('APP-PAGES-SLIDER-011: a backwards pair, or a pair with a one-value publisher, is refused', async () => {
        await expect(
          startServerWithSchema(shopApp([priceBand({ defaultValue: [80, 20] })]))
        ).rejects.toThrow(/defaultValue/)
        await expect(
          startServerWithSchema(
            shopApp([
              priceBand({ publishes: { bindTo: 'products', field: 'price', operator: 'lte' } }),
            ])
          )
        ).rejects.toThrow(/publishes/)
        await startServerWithSchema({
          ...shopApp([priceBand({ publishes: { bindTo: 'products', field: 'price' } })]),
          tables: [
            {
              id: 1,
              name: 'products',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'price', type: 'decimal' },
              ],
            },
          ],
        })
      })

      await test.step('APP-PAGES-SLIDER-012: a one-thumb slider given the range publisher is refused', async () => {
        const products = [
          {
            id: 1,
            name: 'products',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'price', type: 'decimal' },
            ],
          },
        ]
        await expect(
          startServerWithSchema({
            ...shopApp([budget({ bindTo: 'products', field: 'price' })]),
            tables: products,
          })
        ).rejects.toThrow(/publishes/)
        await startServerWithSchema({
          ...shopApp([budget({ bindTo: 'products', field: 'price', operator: 'lte' })]),
          tables: products,
        })
      })

      await startServerWithSchema(shopApp([priceBand()]))
      await page.goto('/shop')
      const thumbs = page.locator('[data-component-type="slider"]').getByRole('slider')

      await test.step('APP-PAGES-SLIDER-007: a pair draws two named thumbs with the fill between them', async () => {
        await expect(thumbs).toHaveCount(2)
        await expect(thumbs.nth(0)).toHaveAttribute('aria-valuenow', '20')
        await expect(thumbs.nth(1)).toHaveAttribute('aria-valuenow', '80')
        await expect(thumbs.nth(0)).toHaveAccessibleName(/Price.*minimum|minimum.*Price/i)
        await expect(thumbs.nth(1)).toHaveAccessibleName(/Price.*maximum|maximum.*Price/i)
        const slider = page.locator('[data-component-type="slider"]')
        const track = await slider.locator('[data-slot="slider-track"]').boundingBox()
        const fill = await slider.locator('[data-slot="slider-range"]').boundingBox()
        expect(track).not.toBeNull()
        expect(fill).not.toBeNull()
        const start = (fill!.x - track!.x) / track!.width
        const end = (fill!.x + fill!.width - track!.x) / track!.width
        expect(start).toBeGreaterThan(0.12)
        expect(start).toBeLessThan(0.28)
        expect(end).toBeGreaterThan(0.72)
        expect(end).toBeLessThan(0.88)
      })

      await test.step('APP-PAGES-SLIDER-015: each thumb states the bounds it can reach, moving with the other', async () => {
        await expect(thumbs.nth(0)).toHaveAttribute('aria-valuemin', '0')
        await expect(thumbs.nth(0)).toHaveAttribute('aria-valuemax', '80')
        await expect(thumbs.nth(1)).toHaveAttribute('aria-valuemin', '20')
        await expect(thumbs.nth(1)).toHaveAttribute('aria-valuemax', '100')
        await thumbs.nth(0).focus()
        await page.keyboard.press('ArrowRight')
        await expect(thumbs.nth(0)).toHaveAttribute('aria-valuenow', '21')
        await expect(thumbs.nth(1)).toHaveAttribute('aria-valuemin', '21')
        await page.keyboard.press('ArrowLeft')
        await expect(thumbs.nth(0)).toHaveAttribute('aria-valuenow', '20')
      })

      await test.step('APP-PAGES-SLIDER-010: a named range writes both ends under its name, low first', async () => {
        const fields = page.locator('[data-component-type="slider"] input[name="price"]')
        await expect(fields).toHaveCount(2)
        await expect(fields.nth(0)).toHaveValue('20')
        await expect(fields.nth(1)).toHaveValue('80')
        await thumbs.nth(0).focus()
        await page.keyboard.press('ArrowRight')
        await expect(fields.nth(0)).toHaveValue('21')
        await expect(fields.nth(1)).toHaveValue('80')
      })

      await test.step('APP-PAGES-SLIDER-008: the two thumbs never cross from the keyboard', async () => {
        await thumbs.nth(0).focus()
        await page.keyboard.press('End')
        await expect(thumbs.nth(0)).toHaveAttribute('aria-valuenow', '80')
        await expect(thumbs.nth(1)).toHaveAttribute('aria-valuenow', '80')
        await thumbs.nth(1).focus()
        await page.keyboard.press('Home')
        await expect(thumbs.nth(1)).toHaveAttribute('aria-valuenow', '80')
        await expect(thumbs.nth(0)).toHaveAttribute('aria-valuenow', '80')
      })

      await test.step('APP-PAGES-SLIDER-009: a slider named through props writes its value into that field', async () => {
        await startServerWithSchema(
          shopApp([
            {
              type: 'slider',
              props: { id: 'score', label: 'Score', name: 'score' },
              min: 0,
              max: 10,
              defaultValue: 7,
            },
          ])
        )
        await page.goto('/shop')
        const slider = page.getByRole('slider', { name: 'Score' })
        await expect(slider).toHaveAttribute('aria-valuenow', '7')
        const field = page.locator('[data-component-type="slider"] input[name="score"]')
        await expect(field).toHaveCount(1)
        await expect(field).toHaveValue('7')
        await slider.focus()
        await page.keyboard.press('ArrowRight')
        await expect(slider).toHaveAttribute('aria-valuenow', '8')
        await expect(field).toHaveValue('8')
      })

      await test.step('APP-PAGES-SLIDER-013: a named slider with no default submits its range start before and after mounting', async () => {
        await startServerWithSchema(
          shopApp([
            {
              type: 'slider',
              props: { id: 'deposit', label: 'Deposit', name: 'deposit' },
              min: 60,
              max: 100,
            },
          ])
        )
        await page.goto('/shop')
        const noScript = await browser.newContext({
          baseURL: new URL(page.url()).origin,
          javaScriptEnabled: false,
        })
        try {
          const still = await noScript.newPage()
          await still.goto('/shop')
          await expect(still.locator('input[name="deposit"]')).toHaveValue('60')
        } finally {
          await noScript.close()
        }
        await expect(page.getByRole('slider', { name: 'Deposit' })).toHaveAttribute(
          'aria-valuenow',
          '60'
        )
        await expect(
          page.locator('[data-component-type="slider"] input[name="deposit"]')
        ).toHaveValue('60')
      })

      await test.step('APP-PAGES-SLIDER-014: a French range names its thumbs in French and speaks the number alone', async () => {
        await startServerWithSchema({
          name: 'catalogue',
          languages: {
            default: 'fr',
            supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' }],
          },
          pages: [
            {
              id: '1',
              name: 'boutique',
              path: '/boutique',
              meta: { lang: 'fr-FR', title: 'Boutique', description: 'Le catalogue' },
              components: [priceBand({ props: { id: 'prix', label: 'Prix', name: 'prix' } })],
            },
          ],
        })
        await page.goto('/boutique')
        const thumbs = page.locator('[data-component-type="slider"]').getByRole('slider')
        await expect(thumbs.nth(0)).toHaveAccessibleName('Prix, minimum')
        await expect(thumbs.nth(1)).toHaveAccessibleName('Prix, maximum')
        for (const [index, value] of ['20', '80'].entries()) {
          const spoken = await thumbs
            .nth(index)
            .evaluate(
              (node) => node.getAttribute('aria-valuetext') ?? node.getAttribute('aria-valuenow')
            )
          expect(spoken).toBe(value)
        }
      })
    }
  )
})

/**
 * Where the `index`-th slider of the page draws its fill and its thumb, each as
 * a fraction of its track's width: the fill's width, and the thumb's centre
 * from the track's start. Read on shadcn/ui's slider anatomy (`slider-track`,
 * `slider-range`, `slider-thumb`), which the mounted slider is drawn on.
 */
const sliderGeometry = async (page: Page, index: number) => {
  const slider = page.locator('[data-component-type="slider"]').nth(index)
  const box = async (slot: string) => {
    const found = await slider.locator(`[data-slot="${slot}"]`).first().boundingBox()
    if (!found) throw new Error(`the slider draws no ${slot}`)
    return found
  }
  const track = await box('slider-track')
  const range = await box('slider-range')
  const thumb = await box('slider-thumb')
  return {
    fill: range.width / track.width,
    thumb: (thumb.x + thumb.width / 2 - track.x) / track.width,
  }
}
