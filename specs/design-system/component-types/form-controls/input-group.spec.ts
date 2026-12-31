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
 * E2E specs for the `input-group` component type
 *
 * User Story: US-DESIGN-SYSTEM-COMPONENT-TYPES-FORM-CONTROLS-INPUT-GROUP
 *
 * Source: src/domain/models/app/pages/components/component-types/form-controls/input-group.ts
 *
 * ─── THE SEAM IS THE COMPONENT ──────────────────────────────────────────────
 *
 * An input-group is not an input with a label stuck to it: it is a PAIR that
 * has to agree on one border, one height and one focus ring. The criteria below
 * assert exactly that agreement — the addon and the input adjacent with no gap,
 * and ONE box drawing the border and the radius (shadcn/ui's InputGroup,
 * `data-slot="input-group"`) around a square, borderless input. Both are
 * computed values, and both are what separates a real group from two elements
 * that happen to sit near each other.
 *
 * ─── AND THE ADDON IS NOT PART OF THE VALUE ─────────────────────────────────
 *
 * The other half of the type's claim is that a `€` prefix never reaches the
 * record. It is asserted on the submitted FORM value rather than on the DOM,
 * because "the addon is outside the input" is a statement about what gets sent,
 * and a renderer could satisfy every geometric assertion here while still
 * prefilling the box with the currency sign.
 */

const buildApp = (components: readonly unknown[]) => ({
  name: 'kit-input-group-app',
  pages: [
    {
      name: 'Kit',
      path: '/kit',
      meta: { lang: 'en-US', title: 'Kit', description: 'The input-group component type' },
      components,
    },
  ],
})

/** An element's top-left corner radius and top border width, in px. */
const cornerAndEdge = (locator: Locator) =>
  locator.evaluate((el) => {
    const style = getComputedStyle(el)
    return {
      radius: Number.parseFloat(style.borderTopLeftRadius),
      border: Number.parseFloat(style.borderTopWidth),
    }
  })

/** A search box whose clear control is drawn: a search-typed group holding a value. */
const searchClearApp = () =>
  buildApp([
    {
      type: 'input-group',
      label: 'Search records',
      name: 'q',
      inputType: 'search',
      value: 'Atelier Nord',
      addons: [{ align: 'inline-start', icon: 'search' }],
      props: { 'data-testid': 'record-search' },
    },
  ])

/**
 * The rules the page's stylesheets declare for a search box's clear control —
 * the `::-webkit-search-cancel-button` pseudo-element Chromium paints inside a
 * search-typed input, split into its resting rule and its hover rule.
 *
 * Read off the stylesheets rather than off `getComputedStyle(input, pseudo)`:
 * Chromium does not resolve that vendor pseudo-element there and answers with
 * the INPUT's own style, so a computed read stays `auto` whatever the page
 * declares. The walk descends into `@layer` and
 * `@media` blocks, where the engine's base layer lives.
 */
const cancelControlRules = (page: Page) =>
  page.evaluate(() => {
    const found: { selector: string; appearance: string; background: string }[] = []
    const walk = (rules: CSSRuleList) => {
      for (const rule of Array.from(rules)) {
        if (
          rule instanceof CSSStyleRule &&
          rule.selectorText.includes('::-webkit-search-cancel-button')
        ) {
          found.push({
            selector: rule.selectorText,
            appearance:
              rule.style.getPropertyValue('-webkit-appearance') ||
              rule.style.getPropertyValue('appearance'),
            background:
              rule.style.getPropertyValue('background-color') ||
              rule.style.getPropertyValue('background'),
          })
        }
        if ('cssRules' in rule && (rule as CSSGroupingRule).cssRules)
          walk((rule as CSSGroupingRule).cssRules)
      }
    }
    for (const sheet of Array.from(document.styleSheets)) {
      try {
        walk(sheet.cssRules)
      } catch {
        // a cross-origin sheet is unreadable and is not the engine's
      }
    }
    return {
      resting: found.filter((rule) => !rule.selector.includes(':hover')),
      hover: found.filter((rule) => rule.selector.includes(':hover')),
    }
  })

/**
 * `-011`: the clear control is drawn in the muted ink, never the browser's own
 * blue cross, and clearing still works.
 */
async function expectTokenisedSearchClear(page: Page): Promise<void> {
  const input = page.getByTestId('record-search').locator('input[type="search"]')
  await expect(input).toHaveValue('Atelier Nord')
  // THEN: the native control is switched off and redrawn in the muted ink,
  // the foreground ink on hover — each a token, never a literal colour
  const rules = await cancelControlRules(page)
  expect(
    rules.resting.some((rule) => rule.appearance === 'none'),
    'no stylesheet switches off the browser’s native clear control'
  ).toBe(true)
  expect(
    rules.resting.some((rule) => /var\(--(color-)?muted-foreground\)/.test(rule.background)),
    'the clear control is not painted in the muted-foreground token'
  ).toBe(true)
  expect(
    rules.hover.some((rule) => /var\(--(color-)?foreground\)/.test(rule.background)),
    'the clear control does not take the foreground token on hover'
  ).toBe(true)

  // AND: it still clears the field — the control sits at the inline end of the
  // box, inside its padding
  await input.focus()
  const box = await input.boundingBox()
  if (box === null) throw new Error('the search input has no box')
  const paddingEnd = await input.evaluate((el) =>
    Number.parseFloat(getComputedStyle(el).paddingRight)
  )
  await page.mouse.click(box.x + box.width - paddingEnd - 7, box.y + box.height / 2)
  await expect(input).toHaveValue('')
}

test.describe('US-DESIGN-SYSTEM-COMPONENT-TYPES-FORM-CONTROLS-INPUT-GROUP: input-group', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-INPUT-GROUP-001: should keep the leading addon out of the input’s value',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: An amount field qualified by a currency
      await startServerWithSchema(
        buildApp([
          {
            type: 'input-group',
            label: 'Amount',
            name: 'amount',
            prefix: '€',
            value: '4120.00',
            props: { 'data-testid': 'amount' },
          },
        ])
      )

      // WHEN: The page is opened
      await page.goto('/kit')
      const group = page.getByTestId('amount')

      // THEN: The currency is readable in the group …
      await expect(group).toContainText('€')

      // … and the control's value is the number alone. A renderer that
      // prefilled `€4120.00` would look identical and write the wrong record
      await expect(group.locator('input')).toHaveValue('4120.00')
      await expect(group.locator('input')).toHaveAttribute('name', 'amount')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-INPUT-GROUP-002: should place the leading addon before the input and the trailing one after it',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: One group carrying both addons at once — the composition the
      // schema says is legal
      await startServerWithSchema(
        buildApp([
          {
            type: 'input-group',
            label: 'Endpoint',
            name: 'endpoint',
            prefix: 'https://',
            suffix: '.sovrium.com',
            value: 'acme',
            props: { 'data-testid': 'endpoint' },
          },
        ])
      )

      // WHEN: The page is opened
      await page.goto('/kit')
      const group = page.getByTestId('endpoint')

      // THEN: The three parts sit in reading order left to right
      const lead = await group.locator('[data-input-group-prefix]').boundingBox()
      const field = await group.locator('input').boundingBox()
      const trail = await group.locator('[data-input-group-suffix]').boundingBox()
      expect(lead !== null && field !== null && trail !== null).toBe(true)
      expect(lead === null || field === null ? -1 : field.x).toBeGreaterThan(lead?.x ?? 0)
      expect(trail === null || field === null ? -1 : trail.x).toBeGreaterThan(field?.x ?? 0)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-INPUT-GROUP-003: should draw one rounded box around the addon and the input, the input itself square',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A group with a leading addon, and a bare group for comparison
      await startServerWithSchema(
        buildApp([
          {
            type: 'input-group',
            label: 'Amount',
            name: 'amount',
            prefix: '€',
            props: { 'data-testid': 'joined' },
          },
          { type: 'input-group', label: 'Note', name: 'note', props: { 'data-testid': 'bare' } },
        ])
      )

      // WHEN: The page is opened
      await page.goto('/kit')
      const box = (id: string) => page.getByTestId(id).locator('[data-slot="input-group"]')
      const field = (id: string) => box(id).locator('input[data-slot="input-group-control"]')
      // THEN: In shadcn/ui's InputGroup the GROUP is the box — it carries the
      // border and the radius, with or without an addon — and the input inside
      // it is square and borderless, so the pair reads as one control. Both
      // groups are asserted: the bare one is what proves the radius lives on
      // the box rather than appearing only when an addon is attached.
      for (const id of ['joined', 'bare']) {
        const outer = await cornerAndEdge(box(id))
        const inner = await cornerAndEdge(field(id))
        expect(outer.radius, `the ${id} group box is rounded`).toBeGreaterThan(0)
        expect(outer.border, `the ${id} group box draws the border`).toBeGreaterThan(0)
        expect(inner.radius, `the ${id} input is square`).toBe(0)
        expect(inner.border, `the ${id} input draws no border of its own`).toBe(0)
      }

      // AND: There is no gap at the seam — two elements a pixel apart are not a
      // group, however alike their borders
      const addon = await page
        .getByTestId('joined')
        .locator('[data-input-group-prefix]')
        .boundingBox()
      const control = await field('joined').boundingBox()
      expect(
        addon === null || control === null ? -1 : Math.abs(control.x - (addon.x + addon.width))
      ).toBeLessThanOrEqual(1)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-INPUT-GROUP-004: should bind the label to the input, never to an addon',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A labelled group whose addon is also text a label could attach to
      await startServerWithSchema(
        buildApp([
          {
            type: 'input-group',
            label: 'Weight',
            name: 'weight',
            suffix: 'kg',
            props: { 'data-testid': 'weight' },
          },
        ])
      )

      // WHEN: The page is opened and the label is used to reach the control
      await page.goto('/kit')
      const labelled = page.getByLabel('Weight')

      // THEN: It resolves to the input itself. An addon is not a control, and a
      // screen reader announcing "Weight, kg" as the field is the failure this
      // asserts against
      await expect(labelled).toHaveAttribute('name', 'weight')
      await labelled.fill('12.5')
      await expect(labelled).toHaveValue('12.5')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-INPUT-GROUP-005: should attach the action as a link to its declared target',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A share box with a control attached to its trailing edge
      await startServerWithSchema(
        buildApp([
          {
            type: 'input-group',
            label: 'Share link',
            name: 'share',
            value: '/s/design-system/7f3a',
            action: { label: 'Open', href: '/s/design-system/7f3a' },
            props: { 'data-testid': 'share' },
          },
        ])
      )

      // WHEN: The page is opened
      await page.goto('/kit')
      const group = page.getByTestId('share')

      // THEN: The control goes where it was told …
      await expect(group.getByRole('link', { name: 'Open' })).toHaveAttribute(
        'href',
        '/s/design-system/7f3a'
      )

      // … and sits after the input, attached rather than floating beside it
      const field = await group.locator('input').boundingBox()
      const control = await group.getByRole('link', { name: 'Open' }).boundingBox()
      expect(control === null || field === null ? -1 : control.x).toBeGreaterThan(field?.x ?? 0)
      expect(
        control === null || field === null ? -1 : Math.abs(control.x - (field.x + field.width))
      ).toBeLessThanOrEqual(1)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-INPUT-GROUP-REGRESSION: an author qualifies a value with addons and a control',
    { tag: ['@regression', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      test.setTimeout(60_000)

      await test.step('Setup: an amount, a hostname and a share box', async () => {
        await startServerWithSchema(
          buildApp([
            {
              type: 'input-group',
              label: 'Amount',
              name: 'amount',
              prefix: '€',
              value: '4120.00',
              props: { 'data-testid': 'amount' },
            },
            {
              type: 'input-group',
              label: 'Endpoint',
              name: 'endpoint',
              prefix: 'https://',
              suffix: '.sovrium.com',
              value: 'acme',
              props: { 'data-testid': 'endpoint' },
            },
            {
              type: 'input-group',
              label: 'Share link',
              name: 'share',
              value: '/s/7f3a',
              action: { label: 'Open', href: '/s/7f3a' },
              props: { 'data-testid': 'share' },
            },
          ])
        )
        await page.goto('/kit')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-INPUT-GROUP-001: the addon is outside the value', async () => {
        await expect(page.getByTestId('amount')).toContainText('€')
        await expect(page.getByTestId('amount').locator('input')).toHaveValue('4120.00')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-INPUT-GROUP-002: prefix, input, suffix in reading order', async () => {
        const group = page.getByTestId('endpoint')
        const lead = await group.locator('[data-input-group-prefix]').boundingBox()
        const trail = await group.locator('[data-input-group-suffix]').boundingBox()
        expect(lead !== null && trail !== null && trail.x > lead.x).toBe(true)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-INPUT-GROUP-003: one rounded box, the input square inside it', async () => {
        const group = page.getByTestId('amount').locator('[data-slot="input-group"]')
        expect((await cornerAndEdge(group)).radius).toBeGreaterThan(0)
        expect(
          (await cornerAndEdge(group.locator('input[data-slot="input-group-control"]'))).radius
        ).toBe(0)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-INPUT-GROUP-004: the label reaches the input', async () => {
        await expect(page.getByLabel('Amount')).toHaveAttribute('name', 'amount')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-INPUT-GROUP-005: the attached control is a link', async () => {
        await expect(page.getByTestId('share').getByRole('link', { name: 'Open' })).toHaveAttribute(
          'href',
          '/s/7f3a'
        )
      })

      // ── Story: APP-DESIGN-SYSTEM-COMPONENT-INPUT-GROUP-REGRESSION-2 ──
      {
        await test.step('APP-DESIGN-SYSTEM-COMPONENT-INPUT-GROUP-REGRESSION-2: a reader can make out the mark leading a field — APP-DESIGN-SYSTEM-COMPONENT-INPUT-GROUP-006: the leading mark reads at icon size', async () => {
          await startServerWithSchema(
            buildApp([
              {
                type: 'input-group',
                label: 'Search contacts',
                name: 'q',
                prefix: '⌕',
                props: { 'data-testid': 'search' },
              },
              { type: 'input', props: { name: 'plain', placeholder: 'Name or email' } },
            ]),
            { freshDatabase: true }
          )
          await page.goto('/kit')
          const addonPx = await page
            .getByTestId('search')
            .locator('[data-input-group-prefix]')
            .evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize))
          expect(addonPx).toBeGreaterThanOrEqual(16)
        })
      }

      {
        // ── Addons, a textarea control and a styled action (-007..-010)
        await startServerWithSchema(
          buildApp([
            {
              type: 'input-group',
              label: 'Search orders',
              name: 'q',
              addons: [
                { align: 'inline-start', icon: 'search' },
                { align: 'inline-end', kbd: '⌘K' },
              ],
              props: { 'data-testid': 'order-search' },
            },
            {
              type: 'input-group',
              label: 'Delivery note',
              name: 'note',
              control: 'textarea',
              addons: [{ align: 'block-end', text: '0 / 280' }],
              props: { 'data-testid': 'note' },
            },
            {
              type: 'input-group',
              label: 'Share link',
              name: 'share',
              value: '/s/7f3a',
              action: { label: 'Open', href: '/s/7f3a', variant: 'secondary', size: 'xs' },
              props: { 'data-testid': 'share' },
            },
          ]),
          { freshDatabase: true }
        )
        await page.goto('/kit')

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-INPUT-GROUP-REGRESSION-3: a support agent searches an order and writes a delivery note in grouped fields — APP-DESIGN-SYSTEM-COMPONENT-INPUT-GROUP-007: the inline addons frame the control', async () => {
          await expect(page.getByTestId('order-search').locator('kbd')).toHaveText('⌘K')
          await expect(page.getByTestId('order-search').locator('input')).toHaveValue('')
        })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-INPUT-GROUP-008: the note is a textarea', async () => {
          await expect(page.getByTestId('note').getByRole('textbox')).toHaveJSProperty(
            'tagName',
            'TEXTAREA'
          )
        })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-INPUT-GROUP-009: the count sits below the note', async () => {
          const field = await boxOf(page.getByTestId('note').getByRole('textbox'), 'the control')
          const count = await boxOf(page.getByTestId('note').getByText('0 / 280'), 'the count')
          expect(count.y).toBeGreaterThanOrEqual(field.y + field.height - 1)
        })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-INPUT-GROUP-010: the action is a small secondary button', async () => {
          const open = page.getByTestId('share').getByRole('link', { name: 'Open' })
          await expect(open).toHaveAttribute('data-variant', 'secondary')
          await expect(open).toHaveAttribute('data-size', 'xs')
        })
      }

      {
        // ── The native clear control (-011)
        await test.step('APP-DESIGN-SYSTEM-COMPONENT-INPUT-GROUP-REGRESSION-4: a reader clears a search box whose clear control wears the theme', async () => {
          await startServerWithSchema(searchClearApp(), { freshDatabase: true })
          await page.goto('/kit')
        })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-INPUT-GROUP-011: the clear control is muted and still clears', async () => {
          await expectTokenisedSearchClear(page)
        })
      }
    }
  )

  // ── A leading mark ───────────────────────
  //
  // A leading icon is drawn at the system's icon size. Twin of `ADMIN-DESIGN-SYSTEM-166`.
  //
  // An addon that is a WORD — a unit, a currency, a domain — sits one rung below the field it
  // labels. A MARK is something the reader recognises rather than reads, so its size floor is the
  // 16 px an icon is drawn at. The second assertion holds the field itself at the step an ordinary
  // input uses, which is what stops a blanket type bump from passing.
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-INPUT-GROUP-006: paints a leading mark at the size an icon is read at',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A search field qualified by a mark, beside an ordinary input
      await startServerWithSchema(
        buildApp([
          {
            type: 'input-group',
            label: 'Search contacts',
            name: 'q',
            prefix: '⌕',
            props: { 'data-testid': 'search' },
          },
          { type: 'input', props: { name: 'plain', placeholder: 'Name or email' } },
        ])
      )
      await page.goto('/kit')

      // WHEN: the mark is measured
      const addon = page.getByTestId('search').locator('[data-input-group-prefix]')
      await expect(addon, 'the group painted no leading addon').toBeVisible()
      const addonPx = await addon.evaluate((element) =>
        Number.parseFloat(getComputedStyle(element).fontSize)
      )

      // THEN: it is drawn at least as large as an icon, not a rung below the
      // value it qualifies
      expect(
        addonPx,
        `the leading addon paints its mark at ${String(addonPx)}px, under the 16px an icon is drawn at`
      ).toBeGreaterThanOrEqual(16)

      // AND — THE FIELD IT QUALIFIES IS UNTOUCHED. A recipe that moved the whole
      // group up the ladder would satisfy the clause above while changing every
      // value in every app, so the group's own input is compared against the
      // plain one beside it and must still match.
      const [groupFieldPx, plainInputPx] = await Promise.all([
        page
          .getByTestId('search')
          .locator('input')
          .first()
          .evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize)),
        page
          .locator('input[name="plain"]')
          .evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize)),
      ])
      expect(
        groupFieldPx,
        `the grouped field now reads at ${String(groupFieldPx)}px against ${String(plainInputPx)}px for an ordinary input`
      ).toBe(plainInputPx)
    }
  )
})

// ── Addons, a textarea control and a styled action
//
// `addons`, `control` and the action's `variant`/`size` (Reference: shadcn/ui Input Group, its
// InputGroupAddon `align` values and InputGroupButton). `prefix` and `suffix` are the inline
// shorthand. Placement is read from measured boxes; the action's look from
// its `data-variant` and `data-size`, never a class.

/** The box of `locator`, or a thrown error naming `what`. */
const boxOf = async (locator: Locator, what: string) => {
  const box = await locator.boundingBox()
  if (!box) throw new Error(`${what} has no layout box`)
  return box
}

test.describe('US-DESIGN-SYSTEM-COMPONENT-TYPES-FORM-CONTROLS-INPUT-GROUP: addons, textarea and action styling', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-INPUT-GROUP-007: inline-start and inline-end addons sit before and after the control, outside its value',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A search field with a leading icon and a trailing keyboard hint
      await startServerWithSchema(
        buildApp([
          {
            type: 'input-group',
            label: 'Search orders',
            name: 'q',
            value: 'ORD-2041',
            addons: [
              { align: 'inline-start', icon: 'search' },
              { align: 'inline-end', kbd: '⌘K' },
            ],
            props: { 'data-testid': 'order-search' },
          },
        ])
      )

      // WHEN: The page is opened
      await page.goto('/kit')
      const group = page.getByTestId('order-search')
      const control = group.locator('input')

      // THEN: The icon is drawn before the control and the hint after it …
      const icon = await boxOf(group.locator('svg').first(), 'the leading icon')
      const kbd = await boxOf(group.locator('kbd'), 'the keyboard hint')
      const field = await boxOf(control, 'the control')
      expect(icon.x + icon.width).toBeLessThanOrEqual(field.x + 1)
      expect(kbd.x).toBeGreaterThanOrEqual(field.x + field.width - 1)
      await expect(group.locator('kbd')).toHaveText('⌘K')

      // … and the value is the order number alone
      await expect(control).toHaveValue('ORD-2041')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-INPUT-GROUP-008: control textarea renders a multi-line control that keeps the group name and value',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A delivery note written in a textarea group
      await startServerWithSchema(
        buildApp([
          {
            type: 'input-group',
            label: 'Delivery note',
            name: 'note',
            control: 'textarea',
            value: 'Leave the parcel with the concierge.',
            props: { 'data-testid': 'note' },
          },
        ])
      )

      // WHEN: The page is opened
      await page.goto('/kit')
      const group = page.getByTestId('note')

      // THEN: The control is a textarea, not an input, carrying the name and value
      await expect(group.locator('input')).toHaveCount(0)
      const textarea = group.getByRole('textbox', { name: 'Delivery note' })
      await expect(textarea).toHaveJSProperty('tagName', 'TEXTAREA')
      await expect(textarea).toHaveAttribute('name', 'note')
      await expect(textarea).toHaveValue('Leave the parcel with the concierge.')

      // AND: It takes a second line
      await textarea.press('End')
      await textarea.press('Enter')
      await textarea.pressSequentially('Ring twice.')
      await expect(textarea).toHaveValue('Leave the parcel with the concierge.\nRing twice.')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-INPUT-GROUP-009: block-start and block-end addons sit above and below the control',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A support message with a heading above and a character count below
      await startServerWithSchema(
        buildApp([
          {
            type: 'input-group',
            label: 'Message',
            name: 'message',
            control: 'textarea',
            addons: [
              { align: 'block-start', text: 'Message to support' },
              { align: 'block-end', text: '0 / 280' },
            ],
            props: { 'data-testid': 'support-message' },
          },
        ])
      )

      // WHEN: The page is opened
      await page.goto('/kit')
      const group = page.getByTestId('support-message')
      const field = await boxOf(group.getByRole('textbox'), 'the control')
      const above = await boxOf(group.getByText('Message to support'), 'the block-start addon')
      const below = await boxOf(group.getByText('0 / 280'), 'the block-end addon')

      // THEN: One addon is above the control and the other below it
      expect(above.y + above.height).toBeLessThanOrEqual(field.y + 1)
      expect(below.y).toBeGreaterThanOrEqual(field.y + field.height - 1)

      // AND: Neither is part of the value
      await expect(group.getByRole('textbox')).toHaveValue('')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-INPUT-GROUP-010: the action takes a button variant and size, and still opens its link',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A share link whose Open action is a small secondary button
      await startServerWithSchema(
        buildApp([
          {
            type: 'input-group',
            label: 'Share link',
            name: 'share',
            value: '/s/design-system/7f3a',
            action: {
              label: 'Open',
              href: '/s/design-system/7f3a',
              variant: 'secondary',
              size: 'xs',
            },
            props: { 'data-testid': 'share' },
          },
        ])
      )

      // WHEN: The page is opened
      await page.goto('/kit')
      const action = page.getByTestId('share').getByRole('link', { name: 'Open' })

      // THEN: The action names the variant and size it was given …
      await expect(action).toHaveAttribute('data-variant', 'secondary')
      await expect(action).toHaveAttribute('data-size', 'xs')

      // … and still points where the action said
      await expect(action).toHaveAttribute('href', '/s/design-system/7f3a')
    }
  )

  // ── THE NATIVE CLEAR CONTROL ──────────────────
  //
  // A search-typed input would draw Chromium's own clear control, a blue ✕ that belongs to no
  // token. The engine's base layer switches the native drawing off and paints the control in the
  // muted ink (`--muted-foreground`, the foreground ink on hover), keeping it a working control
  // that empties the field.
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-INPUT-GROUP-011: a search box draws its clear control in the muted ink rather than the browser’s blue cross, and the control still empties the field',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A search box holding a value
      await startServerWithSchema(searchClearApp())

      // WHEN: The page is opened
      await page.goto('/kit')

      // THEN: The clear control wears the muted ink, and clearing still works
      await expectTokenisedSearchClear(page)
    }
  )
})
