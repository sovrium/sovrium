/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { expectTokenBound, expectTokenNotBound } from '@/specs/fixtures/token-contract'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * Wait until no CSS transition is still running on the page.
 *
 * Reading a computed colour while a transition is in flight returns an
 * interpolated value, not the authored one — and when either endpoint is a
 * non-legacy colour (e.g. the built-in dark `--primary`, an `oklch(...)`),
 * Blink interpolates in Oklab and serializes the in-flight value as
 * `oklab(...)`. Any assertion phrased in `rgb(...)` terms then fails on a
 * perfectly correct stylesheet.
 *
 * Filtered to `CSSTransition` on purpose: a looping `CSSAnimation` (spinner,
 * pulse) never reaches `finished`, and waiting on one would hang.
 */
async function settleCssTransitions(page: Page): Promise<void> {
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .filter((animation) => animation instanceof CSSTransition)
      .every((animation) => animation.playState === 'finished')
  )
}

/** One computed property of the first element matching `selector`. */
async function computed(page: Page, selector: string, property: string): Promise<string> {
  return page
    .locator(selector)
    .first()
    .evaluate((element, name) => window.getComputedStyle(element).getPropertyValue(name), property)
}

/**
 * The computed border radius a radius token resolves to on this page — for
 * comparing an element's corner against the token contract (`--radius-md`,
 * `--radius-lg`, both derived from shadcn's `--radius`) in the browser's own
 * pixel serialization rather than against a hand-copied literal that moves
 * whenever the registry snapshot does.
 */
async function resolvedRadius(page: Page, token: string): Promise<string> {
  return page.evaluate((name) => {
    const probe = document.createElement('span')
    probe.style.borderTopLeftRadius = `var(${name})`
    document.body.append(probe)
    const radius = window.getComputedStyle(probe).borderTopLeftRadius
    probe.remove()
    return radius
  }, token)
}

/**
 * E2E Tests for Component Base Styles And Variants
 *
 * Source: docs/user-stories/as-developer/theming/theme-aware-components.md
 * Source: src/infrastructure/css/styles/component-layer-generators.ts
 *
 * The `@layer components` block is what these tests are about, and most of it
 * is shadowed: `.card`, `.badge`, `.btn*`, `.modal-*`, `.toast`, `.nav`, `.sidebar`, `.data-table
 * th` and the `.alert-*` quartet each have a utilities-layer recipe on every property they set,
 * and Tailwind v4 declares `@layer theme, base, components, utilities`, so utilities win outright.
 *
 * What counts is the handful of rules with no utilities-layer counterpart: `.btn-icon`'s width,
 * the `.form-*` family, and the bare `input, select, textarea` element rule. Those are what this
 * file asserts — plus one invariant: the `btn-*` CLASS has to stay on the DOM, because the
 * renderer reads that token to derive the button's variant.
 *
 * Every assertion here is a computed style or a measured box.
 */

/**
 * A hosted form's choice field and the text input beside it, measured. The
 * choice is the design system's Select: a combobox trigger (`data-name` = the
 * field) holding its shown value and a chevron glyph, loaded on demand — so it
 * is read once live, never on the disabled stand-in drawn while it loads.
 *
 * `textInset` is how far in from the control's outer edge its text starts:
 * the value's left edge for the Select, border plus padding for the input.
 */
async function choiceBesideInput(page: Page, choice: string, input: string) {
  const trigger = page.locator(`[role="combobox"][data-name="${choice}"]`)
  await expect(trigger).toBeEnabled()
  await settleCssTransitions(page)
  return page.evaluate(
    ([choiceName, inputName]) => {
      const box = document.querySelector(`[role="combobox"][data-name="${choiceName}"]`)
      const field = document.querySelector(`input[name="${inputName}"]`)
      const value = box?.querySelector('[data-slot="select-value"]')
      const glyph = box?.querySelector('svg')
      if (!box || !field || !value || !glyph) return undefined
      const style = window.getComputedStyle(field)
      return {
        height: box.getBoundingClientRect().height,
        inputHeight: field.getBoundingClientRect().height,
        textInset: value.getBoundingClientRect().left - box.getBoundingClientRect().left,
        inputTextInset:
          Number.parseFloat(style.borderLeftWidth) + Number.parseFloat(style.paddingLeft),
        glyphWidth: glyph.getBoundingClientRect().width,
        valueClearOfGlyph: glyph.getBoundingClientRect().left - value.getBoundingClientRect().right,
      }
    },
    [choice, input] as const
  )
}

/** A table + form pair: the smallest config that renders a standalone form. */
const formApp = {
  name: 'test-app',
  tables: [
    {
      id: 1,
      name: 'leads',
      fields: [
        { id: 1, name: 'email', type: 'email' as const, required: true },
        { id: 2, name: 'company', type: 'single-line-text' as const },
        {
          id: 3,
          name: 'platform',
          type: 'single-select' as const,
          options: [
            { value: 'shopify', label: 'Shopify' },
            { value: 'woocommerce', label: 'WooCommerce' },
          ],
        },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  forms: [
    {
      id: 1,
      name: 'contact',
      title: 'Contact Sales',
      description: 'We reply within one business day.',
      submitTo: { table: 'leads' },
      fieldGroups: [{ label: 'Your details', fields: ['email', 'company', 'platform'] }],
      fields: [
        { kind: 'table-field' as const, column: 'email' },
        { kind: 'table-field' as const, column: 'company' },
        {
          kind: 'table-field' as const,
          column: 'platform',
          label: 'Which platform?',
          placeholder: 'Choose a platform',
        },
      ],
    },
  ],
  pages: [
    {
      name: 'embedded',
      path: '/embedded',
      meta: { title: 'Embedded' },
      components: [{ type: 'form' as const, formRef: 'contact' }],
    },
  ],
}

/**
 * Two `select.native` controls — the platform's own element, rendered with its
 * utility class string on shadcn/ui's `NativeSelect` anatomy: the `<select>`
 * turns native drawing off in its own recipe and the chevron is a SIBLING
 * glyph (`[data-slot="native-select-icon"]`) in the wrapper, so the shared
 * component-layer select rule leaves it alone. The multiple one is the control
 * proving the chevron is drawn for dropdowns only.
 */
const nativeControlsApp = {
  name: 'test-app',
  pages: [
    {
      name: 'controls',
      path: '/controls',
      meta: { title: 'Controls' },
      components: [
        {
          type: 'native-select' as const,
          props: { id: 'billing-cycle', label: 'Billing cycle' },
          options: [
            { label: 'Monthly', value: 'monthly' },
            { label: 'Yearly', value: 'yearly' },
          ],
        },
        {
          type: 'native-select' as const,
          multiple: true,
          props: { id: 'regions', label: 'Regions' },
          options: [
            { label: 'Europe', value: 'eu' },
            { label: 'North America', value: 'na' },
            { label: 'Asia Pacific', value: 'apac' },
          ],
        },
      ],
    },
  ],
}

/** Thirty invoices — three pages at `pageSize: 10`, so the grid draws a pager. */
const INVOICE_ROWS = Array.from(
  { length: 30 },
  (_unused, i) =>
    `INSERT INTO invoices (reference, total) VALUES ('INV-${String(i + 1).padStart(3, '0')}', ${String((i + 1) * 100)})`
)

/**
 * A paginated grid, whose pager carries the page-size select — a 26px control
 * at caption size, the compact case — beside a full-height `select.native`,
 * the standard case. One page, so both are read under the same stylesheet.
 */
const compactSelectApp = {
  name: 'test-app',
  tables: [
    {
      id: 2,
      name: 'invoices',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const },
        { id: 2, name: 'total', type: 'number' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  pages: [
    {
      name: 'compact',
      path: '/compact',
      meta: { title: 'Compact' },
      components: [
        {
          type: 'table' as const,
          dataSource: { table: 'invoices' },
          pagination: { pageSize: 10 },
        },
        ...nativeControlsApp.pages.flatMap((page) => page.components),
      ],
    },
  ],
}

/**
 * The computed `background-size` of a chevron sized by one length.
 *
 * CSS defines `background-size: 12px` as `12px auto`, and Chromium revisions
 * disagree on which spelling they serialise. The implicit trailing `auto` is
 * dropped so both forms read as the same length, while the length itself is
 * still compared exactly — a 16px chevron never reads as 12px.
 */
async function chevronSize(page: Page, selector: string): Promise<string> {
  const size = await computed(page, selector, 'background-size')
  return size.replace(/^(\S+) auto$/, '$1')
}

/**
 * How far a select's chevron reaches in from the end edge: the background
 * offset from that edge (`right 6px` → 6) plus the drawn width. A value that
 * stays clear of the chevron needs an end padding at least this large.
 *
 * Chromium serialises an authored `right 6px` as `calc(100% - 6px)`, so both
 * spellings are read; a bare length is an offset from the left edge, which is
 * the end edge of a right-to-left control.
 */
async function chevronFootprint(page: Page, selector: string): Promise<number> {
  const positionX = await computed(page, selector, 'background-position-x')
  const size = await computed(page, selector, 'background-size')
  const fromEnd = /^calc\(100% - (.+)\)$/.exec(positionX)?.[1] ?? positionX
  const offset = Number.parseFloat(fromEnd.replace(/^(right|left)\s*/, ''))
  const width = Number.parseFloat(size)
  if (!Number.isFinite(offset) || !Number.isFinite(width)) {
    throw new TypeError(`Unreadable chevron geometry: position-x "${positionX}", size "${size}"`)
  }
  return offset + width
}

/**
 * The sibling chevron glyph shadcn/ui's `NativeSelect` draws beside its
 * `<select>`, and the geometry that says whether the value stays clear of it:
 * the glyph's start edge against the end of the select's content box (its
 * border box minus the end padding). A positive `clearance` means the value
 * never runs under the glyph.
 */
async function nativeSelectGlyph(
  page: Page,
  selectId: string
): Promise<{ count: number; width: number; height: number; clearance: number }> {
  return page.locator(`#${selectId}`).evaluate((select) => {
    const glyphs = Array.from(
      select.parentElement?.querySelectorAll(':scope > [data-slot="native-select-icon"]') ?? []
    )
    const glyph = glyphs[0]
    if (glyph === undefined) return { count: 0, width: 0, height: 0, clearance: 0 }
    const selectBox = select.getBoundingClientRect()
    const glyphBox = glyph.getBoundingClientRect()
    const endPadding = Number.parseFloat(window.getComputedStyle(select).paddingRight)
    return {
      count: glyphs.length,
      width: glyphBox.width,
      height: glyphBox.height,
      clearance: glyphBox.left - (selectBox.right - endPadding),
    }
  })
}

test.describe('US-THEMING-THEME-AWARE-COMPONENTS-001: Component Base Styles And Variants', () => {
  {
    // ── @spec tests ──────────────────────────────────────────────────────────

    test(
      'APP-THEME-COMP-001: a rendered button keeps the btn-* token its variant was derived from',
      { tag: ['@spec', '@domain:theming'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: Two buttons asking for the same variant by the two routes that
        // exist — a `btn-destructive` className, and a `variant` property
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { title: 'Test' },
              components: [
                {
                  type: 'button',
                  props: { className: 'btn btn-destructive', 'data-testid': 'by-class' },
                  children: ['Delete'],
                },
                {
                  type: 'button',
                  variant: 'destructive',
                  props: { 'data-testid': 'by-prop' },
                  children: ['Remove'],
                },
                { type: 'button', props: { 'data-testid': 'plain' }, children: ['Cancel'] },
              ],
            },
          ],
        })

        // WHEN: The page renders
        await page.goto('/')
        await settleCssTransitions(page)

        // THEN: BOTH carry `btn-destructive`. The className route carries it
        // because the author wrote it; the property route carries it because
        // the style processor MINTS it. That is the invariant retiring the
        // `.btn-destructive` RULE must not disturb — `variantFromButtonClassName`
        // reads this token to decide which recipe to apply, so a "cleanup" that
        // stripped the class from the DOM would silently un-style every button
        // styled the className way, while the stylesheet still looked right.
        await expect(page.getByTestId('by-class')).toHaveClass(/\bbtn-destructive\b/)
        await expect(page.getByTestId('by-prop')).toHaveClass(/\bbtn-destructive\b/)

        // AND: The two agree on what they are PAINTED, which is what makes the
        // token a real input rather than a leftover string.
        const byClass = await computed(page, '[data-testid="by-class"]', 'background-color')
        const byProp = await computed(page, '[data-testid="by-prop"]', 'background-color')
        expect(byClass).toBe(byProp)

        // AND — THE CONTROL: a button asking for no variant is painted
        // differently, so the agreement above is not two elements sharing one
        // default. It also carries `btn` and NOT `btn-destructive`, which is
        // what makes the class check above discriminating rather than a fact
        // about every button on the page.
        await expect(page.getByTestId('plain')).not.toHaveClass(/\bbtn-destructive\b/)
        const plain = await computed(page, '[data-testid="plain"]', 'background-color')
        expect(byClass).not.toBe(plain)
      }
    )

    test(
      'APP-THEME-COMP-002: a design colour reaches every button that uses it, with no per-component config',
      { tag: ['@spec', '@domain:theming'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: An app declaring one primary colour and three buttons, none of
        // which mentions a colour
        await startServerWithSchema({
          name: 'test-app',
          design: { colors: { primary: '#7c3aed' } },
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { title: 'Test' },
              components: [
                { type: 'button', props: { 'data-testid': 'a' }, children: ['Save'] },
                { type: 'button', props: { 'data-testid': 'b' }, children: ['Publish'] },
                {
                  type: 'button',
                  props: { className: 'btn btn-primary', 'data-testid': 'c' },
                  children: ['Confirm'],
                },
              ],
            },
          ],
        })

        // WHEN: The page renders
        await page.goto('/')
        await settleCssTransitions(page)

        // THEN: All three are painted the authored colour. The paint comes from
        // the utilities-layer recipe (`bg-[var(--primary,…)]`), NOT from the
        // component-layer `.btn-primary { @apply bg-primary }` rule — which is
        // why the exact value matters here. `#7c3aed` is nothing the platform
        // ships, so a button showing it read the config.
        for (const id of ['a', 'b', 'c']) {
          expect(
            await computed(page, `[data-testid="${id}"]`, 'background-color'),
            `button ${id} did not take the declared primary`
          ).toBe('rgb(124, 58, 237)')
        }
      }
    )

    test(
      'APP-THEME-COMP-003: .btn-icon makes a button as wide as it is regardless of its label',
      { tag: ['@spec', '@domain:theming'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: Three buttons — two icon buttons with very different labels,
        // and one plain button carrying the longer of those labels
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { title: 'Test' },
              components: [
                {
                  type: 'button',
                  props: { className: 'btn-icon', 'data-testid': 'icon-short' },
                  children: ['+'],
                },
                {
                  type: 'button',
                  props: { className: 'btn-icon', 'data-testid': 'icon-long' },
                  children: ['++++++++'],
                },
                {
                  type: 'button',
                  props: { 'data-testid': 'plain-long' },
                  children: ['++++++++'],
                },
              ],
            },
          ],
        })

        // WHEN: The page renders
        await page.goto('/')

        // THEN: The two icon buttons are the SAME width despite different
        // content, and the plain button is wider. `.btn-icon`'s `w-9` is the
        // only declaration in it that survives the cascade — its `p-0` and `h-9`
        // lose to the recipe's `px-3` and `h-8` in `@layer utilities` — so
        // content-independent width is precisely what the rule still buys, and
        // asserting it this way needs no magic number to stay true if the
        // recipe's padding ever moves.
        const short = await page.getByTestId('icon-short').boundingBox()
        const long = await page.getByTestId('icon-long').boundingBox()
        const plain = await page.getByTestId('plain-long').boundingBox()
        expect(short?.width).toBeDefined()
        expect(long?.width).toBe(short?.width)
        expect(plain?.width ?? 0).toBeGreaterThan(short?.width ?? 0)
      }
    )

    test(
      'APP-THEME-COMP-004: the input element rule paints a form field that carries no class of its own',
      { tag: ['@spec', '@domain:theming'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: A standalone form. Its fields are rendered as bare
        // `<input>` / `<select>` elements with no className at all
        await startServerWithSchema(formApp)

        // WHEN: The form page loads
        await page.goto('/forms/contact')
        const field = page.locator('input[name="email"]')
        await expect(field).toBeVisible()

        // THEN: It is painted by the `input, select, textarea` element rule —
        // the one component-layer rule with no utilities-layer competitor on
        // this element, because nothing put a class here to compete with. A
        // bare input under Tailwind's preflight has a square corner and no
        // padding, so a rounded, padded, bordered control IS the rule firing.
        // The corner is the element rule's `rounded-md`, read off the token
        // contract; the non-zero control below keeps a token that resolved to
        // nothing from matching a square, unstyled corner.
        const mdRadius = await resolvedRadius(page, '--radius-md')
        expect(mdRadius).not.toBe('0px')
        expect(await computed(page, 'input[name="email"]', 'border-radius')).toBe(mdRadius)
        expect(await computed(page, 'input[name="email"]', 'padding-left')).toBe('12px')
        expect(await computed(page, 'input[name="email"]', 'border-top-width')).toBe('1px')
        expect(await computed(page, 'input[name="email"]', 'display')).toBe('block')

        // AND: The focus ring is real. It is declared `focus:` rather than
        // `focus-visible:`, so a scripted focus is enough to raise it — and a
        // control that looks styled but cannot show focus is the failure this
        // catches.
        const restingShadow = await computed(page, 'input[name="email"]', 'box-shadow')
        await field.focus()
        await settleCssTransitions(page)
        const focusedShadow = await computed(page, 'input[name="email"]', 'box-shadow')
        expect(focusedShadow).not.toBe(restingShadow)
        expect(focusedShadow).not.toBe('none')
      }
    )

    test(
      'APP-THEME-COMP-005: a page-level input is painted by its recipe instead, because utilities outrank components',
      { tag: ['@spec', '@domain:theming'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: The same app, plus a page component input. This one DOES get a
        // className — the input recipe — where the form field got none
        await startServerWithSchema({
          ...formApp,
          pages: [
            ...formApp.pages,
            {
              name: 'home',
              path: '/',
              meta: { title: 'Test' },
              components: [{ type: 'input', props: { type: 'text', placeholder: 'Search' } }],
            },
          ],
        })

        // WHEN: Both surfaces are read
        await page.goto('/')
        const pageRadius = await computed(page, 'input', 'border-radius')

        await page.goto('/forms/contact')
        const formRadius = await computed(page, 'input[name="email"]', 'border-radius')

        // THEN: They differ, and they differ in the direction the cascade
        // predicts. The recipe lands in `@layer utilities` and the element rule
        // in `@layer components`; Tailwind v4 declares
        // `@layer theme, base, components, utilities`, so where both apply the
        // recipe wins. This is the assertion that would catch someone
        // "consolidating" the two — the component rule is not dead code, it is
        // the only thing painting an unclassed control.
        //
        // The two corners are read off the token contract. The input recipe is
        // shadcn's `rounded-lg`, which is `--radius` itself (0.625rem, 10px at
        // the default scale); the element rule is `rounded-md`, one rung below.
        const lgRadius = await resolvedRadius(page, '--radius-lg')
        expect(lgRadius).not.toBe('0px')
        expect(pageRadius).toBe(lgRadius)
        expect(formRadius).toBe(await resolvedRadius(page, '--radius-md'))
        expect(formRadius).not.toBe(pageRadius)
        // The corner is the discriminating property. The font size is not: shadcn's input recipe is
        // `text-base md:text-sm`, so at this desktop viewport both controls are set in `text-sm`,
        // and asserting they differ would assert a breakpoint.
      }
    )

    test(
      'APP-THEME-COMP-006: .form-page draws the standalone form shell — centred and bounded',
      { tag: ['@spec', '@domain:theming'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: A standalone form
        await startServerWithSchema(formApp)

        // WHEN: The form page loads at the default 1280px viewport
        await page.goto('/forms/contact')
        const shell = page.locator('main.form-page')
        await expect(shell).toBeVisible()

        // THEN: It is a bounded, centred column rather than an edge-to-edge
        // stack of bare controls. `max-w-2xl` is 672px; the assertion is that
        // the shell is narrower than the viewport and equally inset on both
        // sides, so it survives a change of breakpoint padding.
        expect(await computed(page, 'main.form-page', 'max-width')).toBe('672px')
        expect(await computed(page, 'main.form-page', 'display')).toBe('flex')
        expect(await computed(page, 'main.form-page', 'flex-direction')).toBe('column')

        const box = await shell.boundingBox()
        const viewport = page.viewportSize()
        expect(box?.width ?? 0).toBeLessThan(viewport?.width ?? 0)
        expect(Math.round(box?.x ?? 0)).toBe(
          Math.round((viewport?.width ?? 0) - (box?.x ?? 0) - (box?.width ?? 0))
        )
      }
    )

    test(
      'APP-THEME-COMP-007: .form-page > form draws the card the fields sit in',
      { tag: ['@spec', '@domain:theming'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: A standalone form
        await startServerWithSchema(formApp)

        // WHEN: The form page loads
        await page.goto('/forms/contact')
        await expect(page.locator('main.form-page > form')).toBeVisible()

        // THEN: The form element is a raised card — border, radius, padding and
        // a shadow. The `<form>` carries its own layout utilities from the
        // shared form-layout contract (`computeFormLayoutClasses()`, a
        // full-width column stack) but no surface, so every one of these
        // properties comes from the component-layer rule and nothing else.
        // Named by helper rather than by literal: the contract's class values
        // can move, and a copy of them here would rot without
        // this test ever going red.
        expect(await computed(page, 'main.form-page > form', 'border-top-width')).toBe('1px')
        // The card corner is `rounded-lg` — shadcn's `--radius` itself — read
        // off the token contract rather than pinned as a pixel literal.
        const lgRadius = await resolvedRadius(page, '--radius-lg')
        expect(lgRadius).not.toBe('0px')
        expect(await computed(page, 'main.form-page > form', 'border-radius')).toBe(lgRadius)
        expect(await computed(page, 'main.form-page > form', 'padding-top')).toBe('32px')
        expect(await computed(page, 'main.form-page > form', 'box-shadow')).not.toBe('none')

        // AND — THE CONTROL: the layout utilities still win where they overlap.
        // A rule that had grown to set the form's own display would silently
        // break the field stack.
        expect(await computed(page, 'main.form-page > form', 'display')).toBe('flex')
      }
    )

    test(
      'APP-THEME-COMP-008: .form-title and .form-description carry the standalone form type hierarchy',
      { tag: ['@spec', '@domain:theming'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: A standalone form declaring a title and a description
        await startServerWithSchema(formApp)

        // WHEN: The form page loads
        await page.goto('/forms/contact')
        await expect(page.locator('.form-title')).toHaveText('Contact Sales')
        await expect(page.locator('.form-description')).toHaveText(
          'We reply within one business day.'
        )

        // THEN: The title is drawn at the rule's size and weight, not at the
        // browser's `<h1>` default. The heading carries no other class, so the
        // component-layer rule is the only thing that could produce these —
        // preflight would leave an `<h1>` at the inherited size.
        //
        // ─── 36px IS THE EXPECTATION. DO NOT MOVE IT TO MATCH THE RENDER. ───
        //
        // The standalone form's title is that page's h1, so it takes the h1
        // rung, `text-4xl`, and its description the lead rung, `text-xl`: the
        // pair `computeHeadingClasses` and `computeBodyClasses` draw for a
        // title and its deck anywhere else. The engine draws shadcn/ui's ladder (DEC-1689 point 9),
        // where that pair is shadcn's own typography
        // h1 and lead, 36px over 20px. A title read at 30px is the rule
        // re-pointed one rung down, off the h1 it pairs with.
        expect(await computed(page, '.form-title', 'font-size')).toBe('36px')
        expect(await computed(page, '.form-title', 'font-weight')).toBe('600')

        // AND: The description is visibly subordinate — smaller, and a
        // different colour. Asserting the RELATIONSHIP rather than two literals
        // is what keeps this true through a palette change while still failing
        // if the pair ever renders identically.
        const titleSize = Number.parseFloat(await computed(page, '.form-title', 'font-size'))
        const descriptionSize = Number.parseFloat(
          await computed(page, '.form-description', 'font-size')
        )
        expect(descriptionSize).toBeLessThan(titleSize)
        expect(await computed(page, '.form-description', 'color')).not.toBe(
          await computed(page, '.form-title', 'color')
        )

        // AND: The description is measure-bounded, so a long one wraps at a
        // readable line length instead of running the width of the card.
        expect(await computed(page, '.form-description', 'max-width')).not.toBe('none')
      }
    )

    test(
      'APP-THEME-COMP-009: the description tightens under the title on a standalone page only',
      { tag: ['@spec', '@domain:theming'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: One form reachable two ways — standalone at `/forms/contact`,
        // and embedded in a page via `formRef`
        await startServerWithSchema(formApp)

        // WHEN: The standalone page is read
        await page.goto('/forms/contact')
        const standalone = await computed(page, '.form-description', 'margin-top')

        // AND: The embedded rendering of the same form is read
        await page.goto('/embedded')
        await expect(page.locator('.form-description')).toBeVisible()
        const embedded = await computed(page, '.form-description', 'margin-top')

        // THEN: The standalone description is pulled UP against the title,
        // and the embedded one is pushed DOWN. Both are the same class on the
        // same markup; only `.form-page .form-description` and the embedded
        // path's own `mt-2` utility separate them, so this is the scoping
        // decision asserted as behaviour.
        //
        // Deleting the descendant selector would make both `8px` and every
        // other assertion in this file would still pass — which is exactly why
        // this one is written as a two-sided comparison rather than as one
        // literal.
        expect(Number.parseFloat(standalone)).toBeLessThan(0)
        expect(Number.parseFloat(embedded)).toBeGreaterThan(0)
      }
    )

    test(
      'APP-THEME-COMP-010: .form-group-label rules a field group off from the fields under it',
      { tag: ['@spec', '@domain:theming'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: A standalone form whose fields are gathered under one group
        await startServerWithSchema(formApp)

        // WHEN: The form page loads
        await page.goto('/forms/contact')
        await expect(page.locator('.form-group-label')).toHaveText('Your details')

        // THEN: The label is separated from its fields by a real rule, not by
        // whitespace. The heading already carries `text-foreground text-base
        // font-semibold` as UTILITIES, which shadow the identical parts of the
        // component-layer rule — so the border and the padding beneath it are
        // the only properties the surviving rule contributes, and they are the
        // only ones worth asserting here.
        expect(await computed(page, '.form-group-label', 'border-bottom-width')).toBe('1px')
        expect(await computed(page, '.form-group-label', 'border-bottom-style')).not.toBe('none')
        expect(await computed(page, '.form-group-label', 'padding-bottom')).toBe('8px')
      }
    )

    test(
      'APP-THEME-COMP-011: dark mode repaints a rendered component from the app dark tokens',
      { tag: ['@spec', '@domain:theming'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: An app declaring a light and a dark primary
        await startServerWithSchema({
          name: 'test-app',
          design: {
            colors: { primary: '#7c3aed' },
            darkColors: { primary: '#22d3ee' },
          },
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { title: 'Test' },
              components: [{ type: 'button', props: { 'data-testid': 'cta' }, children: ['Save'] }],
            },
          ],
        })

        // WHEN: The page is read light, then dark
        await page.goto('/')
        await settleCssTransitions(page)
        const light = await computed(page, '[data-testid="cta"]', 'background-color')

        await page.evaluate(() => document.documentElement.classList.add('dark'))
        await settleCssTransitions(page)
        const dark = await computed(page, '[data-testid="cta"]', 'background-color')

        // THEN: The button is repainted, at BOTH declared values. Asserting the
        // exact pair rather than "they differ" is what stops this passing on a
        // dark mode that fell back to some platform default — which looks
        // correct in a screenshot and ignores the config entirely.
        expect(light).toBe('rgb(124, 58, 237)')
        expect(dark).toBe('rgb(34, 211, 238)')
      }
    )

    test(
      "APP-THEME-COMP-012: a hosted form's select is drawn like the text input beside it",
      { tag: ['@spec', '@domain:theming'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: A standalone form with a text input (`company`) and a
        // single-select (`platform`) whose empty leading choice is labelled by
        // the field placeholder. The choice is drawn as the design system's
        // Select — a trigger the reader opens — never the browser's drop-down
        await startServerWithSchema(formApp)

        // WHEN: The form page loads
        await page.goto('/forms/contact')
        const trigger = page.locator('[role="combobox"][data-name="platform"]')
        await expect(page.locator('input[name="company"]')).toBeVisible()
        const closed = await choiceBesideInput(page, 'platform', 'company')
        expect(closed).toBeDefined()

        // THEN: No browser drop-down is drawn: the field is the Select's trigger
        await expect(page.locator('select[name="platform"]')).toHaveCount(0)
        await expect(trigger).toHaveAttribute('data-component-type', 'select')

        // AND: Sovrium's chevron stands in for the browser's arrow, and the
        // shown value stops short of it
        expect(closed?.glyphWidth).toBe(16)
        expect(closed?.valueClearOfGlyph).toBeGreaterThanOrEqual(0)

        // AND: It stands exactly as tall as the input next to it, so a row of
        // mixed controls lines up.
        expect(closed?.height).toBe(closed?.inputHeight)

        // AND: While nothing is chosen, "Choose a platform" is shown in the
        // muted colour an input's placeholder uses — not in the full
        // foreground colour that makes it read as an answer.
        await expect(trigger).toHaveText('Choose a platform')
        await expect(trigger).toHaveAttribute('data-placeholder', '')
        await expectTokenBound(trigger, 'color', ['--color-muted-foreground'])

        // AND — THE CONTROL: once a real option is chosen the trigger takes the
        // foreground colour an input's typed value has. Without this the
        // assertion above would pass on a Select that is simply always muted.
        await trigger.click()
        await page.getByRole('option', { name: 'Shopify', exact: true }).click()
        await expect(page.locator('input[name="platform"]')).toHaveValue('shopify')
        await expect(trigger).not.toHaveAttribute('data-placeholder', '')
        await settleCssTransitions(page)
        expect(await computed(page, '[role="combobox"][data-name="platform"]', 'color')).toBe(
          await computed(page, 'input[name="company"]', 'color')
        )
        await expectTokenNotBound(trigger, 'color', ['--color-muted-foreground'])

        // AND: Its text starts where the input's does, so the two read as one
        // column of answers
        expect(closed?.textInset).toBe(closed?.inputTextInset)
      }
    )

    test(
      'APP-THEME-COMP-013: a native select draws exactly one chevron with its value kept clear of it, and a multi-select stays without one',
      { tag: ['@spec', '@domain:theming'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: Two platform selects (`select.native`), drawn on shadcn/ui's
        // `NativeSelect` anatomy. One takes a single value, one takes several
        await startServerWithSchema(nativeControlsApp)

        // WHEN: The page loads
        await page.goto('/controls')
        await expect(page.locator('#billing-cycle')).toBeVisible()
        await expect(page.locator('#regions')).toBeVisible()
        await settleCssTransitions(page)

        // THEN: The single-value select draws nothing of its own — the browser
        // arrow is off — and carries NO background chevron: the shared
        // component-layer rule skips a native select, because its recipe
        // paints the chevron as a sibling glyph and a second one would double it.
        expect(await computed(page, '#billing-cycle', 'appearance')).toBe('none')
        expect(await computed(page, '#billing-cycle', 'background-image')).toBe('none')

        // AND: Exactly ONE chevron is drawn — the 16px sibling glyph.
        const glyph = await nativeSelectGlyph(page, 'billing-cycle')
        expect(glyph.count).toBe(1)
        expect(glyph.width).toBe(16)
        expect(glyph.height).toBe(16)

        // AND: Its value stays clear of that glyph: the select's content box
        // ends before the glyph begins, which is what its 32px end padding buys.
        expect(await computed(page, '#billing-cycle', 'padding-right')).toBe('32px')
        expect(glyph.clearance).toBeGreaterThanOrEqual(0)

        // AND — THE CONTROL: a multi-select is a list box, not a dropdown. It
        // gets no chevron by either route, which is what proves the glyph
        // above is drawn for single-value selects and not for every select.
        expect(await computed(page, '#regions', 'background-image')).toBe('none')
        expect((await nativeSelectGlyph(page, 'regions')).count).toBe(0)
      }
    )

    test(
      'APP-THEME-COMP-014: a compact select reserves proportionate room for a smaller chevron, and a full-height native select keeps its own 16px glyph',
      { tag: ['@spec', '@domain:theming'] },
      async ({ page, startServerWithSchema, executeQuery }) => {
        // GIVEN: One page holding a paginated grid over thirty invoices — so
        // its pager, and the pager's 26px page-size select, render — and a
        // full-height `select.native` beside it as the control
        await startServerWithSchema(compactSelectApp)
        await executeQuery([...INVOICE_ROWS])

        // WHEN: The page loads and the grid has drawn its pager
        await page.goto('/compact')
        await expect(page.locator('select[data-page-size]')).toBeVisible()
        await expect(page.locator('#billing-cycle')).toBeVisible()
        await settleCssTransitions(page)

        // THEN: The pager select reserves at most 24px at its end. A 26px
        // control holding "10" was reserving the same 36px as a 36px form
        // field, which is what pushed the pager's own label onto a second line.
        const pagerEnd = Number.parseFloat(
          await computed(page, 'select[data-page-size]', 'padding-inline-end')
        )
        expect(pagerEnd).toBeLessThanOrEqual(24)

        // AND: Its chevron is drawn smaller — 12px, not the 16px a full-height
        // control carries — so the smaller room still holds it.
        expect(await chevronSize(page, 'select[data-page-size]')).toBe('12px')

        // AND: The chevron sits wholly inside that reserved room, so the value
        // never runs under it: its offset from the end edge plus its own 12px
        // fits within the end padding.
        expect(await chevronFootprint(page, 'select[data-page-size]')).toBeLessThanOrEqual(pagerEnd)

        // AND — THE CONTROL: the full-height native select on the same page is
        // untouched by the compact variant: no background chevron, its own
        // 32px end inset, and its one 16px sibling glyph. So the compact sizing
        // is opted into by the pager and not applied to every select.
        expect(await computed(page, '#billing-cycle', 'background-image')).toBe('none')
        expect(await computed(page, '#billing-cycle', 'padding-inline-end')).toBe('32px')
        const glyph = await nativeSelectGlyph(page, 'billing-cycle')
        expect(glyph.count).toBe(1)
        expect(glyph.width).toBe(16)
      }
    )
  }

  // ── @regression test ─────────────────────────────────────────────────────
  // ONE OPTIMIZED test covering every surviving component-layer rule in a
  // single boot of one app.

  test(
    'APP-THEME-COMP-VARIANTS-REGRESSION: the surviving component-layer rules paint what nothing else does',
    { tag: ['@regression', '@domain:theming'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      await test.step('Setup: one app with a standalone form, an embedded copy, and buttons', async () => {
        await startServerWithSchema({
          ...formApp,
          tables: [...formApp.tables, ...compactSelectApp.tables],
          design: {
            colors: { primary: '#7c3aed' },
            darkColors: { primary: '#22d3ee' },
          },
          pages: [
            ...formApp.pages,
            ...nativeControlsApp.pages,
            ...compactSelectApp.pages,
            {
              name: 'home',
              path: '/',
              meta: { title: 'Test' },
              components: [
                { type: 'input', props: { type: 'text', placeholder: 'Search' } },
                { type: 'button', props: { 'data-testid': 'cta' }, children: ['Save'] },
                {
                  type: 'button',
                  props: { className: 'btn btn-destructive', 'data-testid': 'by-class' },
                  children: ['Delete'],
                },
                {
                  type: 'button',
                  variant: 'destructive',
                  props: { 'data-testid': 'by-prop' },
                  children: ['Remove'],
                },
                {
                  type: 'button',
                  props: { className: 'btn-icon', 'data-testid': 'icon-short' },
                  children: ['+'],
                },
                {
                  type: 'button',
                  props: { className: 'btn-icon', 'data-testid': 'icon-long' },
                  children: ['++++++++'],
                },
                {
                  type: 'button',
                  props: { 'data-testid': 'plain-long' },
                  children: ['++++++++'],
                },
              ],
            },
          ],
        })
        await executeQuery([...INVOICE_ROWS])
        await page.goto('/')
        await settleCssTransitions(page)
      })

      await test.step('APP-THEME-COMP-001: a rendered button keeps its btn-* token', async () => {
        await expect(page.getByTestId('by-class')).toHaveClass(/\bbtn-destructive\b/)
        await expect(page.getByTestId('by-prop')).toHaveClass(/\bbtn-destructive\b/)
        const byClass = await computed(page, '[data-testid="by-class"]', 'background-color')
        const byProp = await computed(page, '[data-testid="by-prop"]', 'background-color')
        expect(byClass).toBe(byProp)
        expect(byClass).not.toBe(await computed(page, '[data-testid="cta"]', 'background-color'))
      })

      await test.step('APP-THEME-COMP-002: a design colour reaches every button that uses it', async () => {
        expect(await computed(page, '[data-testid="cta"]', 'background-color')).toBe(
          'rgb(124, 58, 237)'
        )
      })

      await test.step('APP-THEME-COMP-003: .btn-icon fixes width independently of the label', async () => {
        const short = await page.getByTestId('icon-short').boundingBox()
        const long = await page.getByTestId('icon-long').boundingBox()
        const plain = await page.getByTestId('plain-long').boundingBox()
        expect(long?.width).toBe(short?.width)
        expect(plain?.width ?? 0).toBeGreaterThan(short?.width ?? 0)
      })

      await test.step('APP-THEME-COMP-005: a page-level input takes the recipe radius', async () => {
        const lgRadius = await resolvedRadius(page, '--radius-lg')
        expect(lgRadius).not.toBe('0px')
        expect(await computed(page, 'input', 'border-radius')).toBe(lgRadius)
      })

      await test.step('APP-THEME-COMP-011: dark mode repaints from the declared dark token', async () => {
        await page.evaluate(() => document.documentElement.classList.add('dark'))
        await settleCssTransitions(page)
        expect(await computed(page, '[data-testid="cta"]', 'background-color')).toBe(
          'rgb(34, 211, 238)'
        )
        await page.evaluate(() => document.documentElement.classList.remove('dark'))
        // Toggling `.dark` re-animates every colour-transitioning component.
        // Without this settle the NEXT steps read mid-flight values: Blink
        // interpolates a light↔dark pair in Oklab and serializes the in-flight
        // colour as `oklab(...)` rather than the authored `rgb(...)`.
        await settleCssTransitions(page)
      })

      await test.step('APP-THEME-COMP-009: the embedded description is pushed down, not pulled up', async () => {
        await page.goto('/embedded')
        await expect(page.locator('.form-description')).toBeVisible()
        const embedded = await computed(page, '.form-description', 'margin-top')
        expect(Number.parseFloat(embedded)).toBeGreaterThan(0)
      })

      await test.step('APP-THEME-COMP-006: .form-page draws a centred, bounded shell', async () => {
        await page.goto('/forms/contact')
        await expect(page.locator('main.form-page')).toBeVisible()
        expect(await computed(page, 'main.form-page', 'max-width')).toBe('672px')
        expect(await computed(page, 'main.form-page', 'flex-direction')).toBe('column')
      })

      await test.step('APP-THEME-COMP-007: .form-page > form draws the card', async () => {
        expect(await computed(page, 'main.form-page > form', 'border-radius')).toBe(
          await resolvedRadius(page, '--radius-lg')
        )
        expect(await computed(page, 'main.form-page > form', 'box-shadow')).not.toBe('none')
      })

      await test.step('APP-THEME-COMP-008: the title outranks the description', async () => {
        // 36px is the expectation, the h1 rung `text-4xl` — see the `@spec`
        // arm. A 30px reading is a `.form-title` rule moved off the h1 rung.
        expect(await computed(page, '.form-title', 'font-size')).toBe('36px')
        const titleSize = Number.parseFloat(await computed(page, '.form-title', 'font-size'))
        const descriptionSize = Number.parseFloat(
          await computed(page, '.form-description', 'font-size')
        )
        expect(descriptionSize).toBeLessThan(titleSize)
      })

      await test.step('APP-THEME-COMP-009: the standalone description is pulled up', async () => {
        expect(
          Number.parseFloat(await computed(page, '.form-description', 'margin-top'))
        ).toBeLessThan(0)
      })

      await test.step('APP-THEME-COMP-010: .form-group-label carries a real rule', async () => {
        expect(await computed(page, '.form-group-label', 'border-bottom-width')).toBe('1px')
        expect(await computed(page, '.form-group-label', 'padding-bottom')).toBe('8px')
      })

      await test.step('APP-THEME-COMP-004: an unclassed form field is painted by the element rule', async () => {
        const field = page.locator('input[name="email"]')
        await expect(field).toBeVisible()
        expect(await computed(page, 'input[name="email"]', 'border-radius')).toBe(
          await resolvedRadius(page, '--radius-md')
        )
        expect(await computed(page, 'input[name="email"]', 'border-top-width')).toBe('1px')
        const resting = await computed(page, 'input[name="email"]', 'box-shadow')
        await field.focus()
        await settleCssTransitions(page)
        expect(await computed(page, 'input[name="email"]', 'box-shadow')).not.toBe(resting)
      })

      await test.step("APP-THEME-COMP-012: a hosted form's select is drawn like the text input beside it", async () => {
        const trigger = page.locator('[role="combobox"][data-name="platform"]')
        const closed = await choiceBesideInput(page, 'platform', 'company')
        await expect(page.locator('select[name="platform"]')).toHaveCount(0)
        expect(closed?.glyphWidth).toBe(16)
        expect(closed?.valueClearOfGlyph).toBeGreaterThanOrEqual(0)
        expect(closed?.height).toBe(closed?.inputHeight)
        await expect(trigger).toHaveText('Choose a platform')
        await expectTokenBound(trigger, 'color', ['--color-muted-foreground'])
        await trigger.click()
        await page.getByRole('option', { name: 'Shopify', exact: true }).click()
        await expect(page.locator('input[name="platform"]')).toHaveValue('shopify')
        await settleCssTransitions(page)
        expect(await computed(page, '[role="combobox"][data-name="platform"]', 'color')).toBe(
          await computed(page, 'input[name="company"]', 'color')
        )
        expect(closed?.textInset).toBe(closed?.inputTextInset)
      })

      await test.step('APP-THEME-COMP-013: a native select draws exactly one chevron, a multi-select none', async () => {
        await page.goto('/controls')
        await expect(page.locator('#billing-cycle')).toBeVisible()
        await settleCssTransitions(page)
        expect(await computed(page, '#billing-cycle', 'appearance')).toBe('none')
        expect(await computed(page, '#billing-cycle', 'background-image')).toBe('none')
        const glyph = await nativeSelectGlyph(page, 'billing-cycle')
        expect(glyph.count).toBe(1)
        expect(glyph.width).toBe(16)
        expect(glyph.height).toBe(16)
        expect(await computed(page, '#billing-cycle', 'padding-right')).toBe('32px')
        expect(glyph.clearance).toBeGreaterThanOrEqual(0)
        expect(await computed(page, '#regions', 'background-image')).toBe('none')
        expect((await nativeSelectGlyph(page, 'regions')).count).toBe(0)
      })

      await test.step('APP-THEME-COMP-014: a compact select reserves proportionate room for a smaller chevron', async () => {
        await page.goto('/compact')
        await expect(page.locator('select[data-page-size]')).toBeVisible()
        await settleCssTransitions(page)
        const pagerEnd = Number.parseFloat(
          await computed(page, 'select[data-page-size]', 'padding-inline-end')
        )
        expect(pagerEnd).toBeLessThanOrEqual(24)
        expect(await chevronSize(page, 'select[data-page-size]')).toBe('12px')
        expect(await chevronFootprint(page, 'select[data-page-size]')).toBeLessThanOrEqual(pagerEnd)
        expect(await computed(page, '#billing-cycle', 'background-image')).toBe('none')
        expect(await computed(page, '#billing-cycle', 'padding-inline-end')).toBe('32px')
        const glyph = await nativeSelectGlyph(page, 'billing-cycle')
        expect(glyph.count).toBe(1)
        expect(glyph.width).toBe(16)
      })
    }
  )
})
