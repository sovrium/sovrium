/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { expectTokenBound } from '@/specs/fixtures/token-contract'
import type { Locator } from '@playwright/test'

/** Colour roles: the `--color-*` theme variable first, the shadcn variable as fallback. */
const POPOVER = ['--color-popover', '--popover'] as const
const BORDER = ['--color-border', '--border'] as const
const FOREGROUND = ['--color-foreground', '--foreground'] as const
const BACKGROUND = ['--color-background', '--background'] as const

test.use({ serverMode: 'inprocess' })

/**
 * A two-language landing page for a coffee roastery: English and French, with
 * English as the fallback, and the switcher sitting in the header beside the
 * brand — where the landing-page template places it.
 */
const roasteryLandingSchema = {
  name: 'northwind-roasters',
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
    ],
    fallback: 'en',
  },
  pages: [
    {
      name: 'home',
      path: '/',
      meta: {
        lang: 'en-US',
        title: 'Northwind Roasters',
        description: 'Small-batch coffee, roasted every Tuesday',
      },
      components: [
        {
          type: 'container',
          element: 'header',
          props: { className: 'flex items-center justify-between px-6 py-4' },
          children: [
            { type: 'text', element: 'span', content: 'Northwind Roasters' },
            { type: 'language-switcher', props: { variant: 'dropdown', className: 'ml-auto' } },
          ],
        },
        {
          type: 'text',
          element: 'h1',
          content: 'Small-batch coffee, roasted every Tuesday',
        },
      ],
    },
  ],
} as const

/** What the trigger shows, as the reader sees it (hidden elements left out). */
const shownText = (trigger: Locator): Promise<string> =>
  trigger.evaluate((element) => (element as HTMLElement).innerText.trim())

/**
 * APP-COMPONENTS-LANGUAGE-SWITCHER-011 — a compact header that marks languages
 * by code: the home page's menu trigger reads EN or FR, while the shop page's
 * menu, which sets no `triggerLabel`, keeps reading the language name.
 */
const compactHeaderSchema = {
  name: 'northwind-roasters',
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
    ],
  },
  pages: [
    {
      name: 'home',
      path: '/',
      meta: { title: 'Northwind Roasters' },
      components: [
        {
          type: 'container',
          element: 'header',
          props: { className: 'flex items-center justify-between px-6 py-4' },
          children: [
            { type: 'text', element: 'span', content: 'Northwind Roasters' },
            { type: 'language-switcher', triggerLabel: 'code', props: { className: 'ml-auto' } },
          ],
        },
        { type: 'text', element: 'h1', content: 'Small-batch coffee, roasted every Tuesday' },
      ],
    },
    {
      name: 'shop',
      path: '/shop',
      meta: { title: 'Shop' },
      components: [
        { type: 'language-switcher', props: { className: 'ml-auto' } },
        { type: 'text', element: 'h1', content: 'Our beans' },
      ],
    },
  ],
} as const

/**
 * APP-COMPONENTS-LANGUAGE-SWITCHER-006 — the landing-page template's header,
 * drawn as "EN · FR": with two languages, the `toggle` variant is one link to the other language
 * rather than a menu of two.
 */
const bistroToggleSchema = {
  ...roasteryLandingSchema,
  name: 'tablee',
  pages: [
    {
      name: 'home',
      path: '/',
      meta: {
        lang: 'en-GB',
        title: 'Tablée',
        description: 'Table bookings for independent restaurants',
      },
      components: [
        {
          type: 'container',
          element: 'header',
          children: [
            { type: 'text', element: 'span', content: 'Tablée' },
            { type: 'language-switcher', props: { variant: 'toggle', className: 'ml-auto' } },
          ],
        },
        { type: 'text', element: 'h1', content: 'Every table, every evening, in one screen.' },
      ],
    },
  ],
} as const

/**
 * E2E Tests for Component Children & Language Switcher
 *
 * Source: src/domain/models/app/component/common.ts
 *         src/domain/models/app/component/language-switcher.ts
 *
 * Test Organization:
 * 1. @spec tests - One per spec in schema (13 tests) - Exhaustive acceptance criteria
 * 2. @regression test - ONE optimized multi-server integration test
 */

test.describe('US-PAGES-PAGE-COMPONENTS-001: Component Children & Language Switcher', () => {
  // ============================================================================
  // SUB-STORY: Component Children
  // ============================================================================

  test.describe('Children', () => {
    test(
      'APP-COMPONENTS-CHILDREN-001: should render nested component structure in DOM',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: children array for component templates
        await startServerWithSchema({
          name: 'test-app',
          components: [
            {
              name: 'card',
              type: 'container',
              children: [
                { type: 'container', props: { className: 'header' } },
                { type: 'container', props: { className: 'body' } },
              ],
            },
          ],
          pages: [{ name: 'Home', path: '/', components: [{ component: 'card', vars: {} }] }],
        })

        // WHEN: array contains child component objects
        await page.goto('/')

        // THEN: it should render nested component structure in DOM
        const card = page.locator('[data-testid="component-card"]')
        await expect(card.locator('div.header')).toBeVisible()
        await expect(card.locator('div.body')).toBeVisible()
      }
    )

    test(
      'APP-COMPONENTS-CHILDREN-002: should render child element based on type',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: child with required type
        await startServerWithSchema({
          name: 'test-app',
          components: [
            {
              name: 'multi-type',
              type: 'container',
              children: [
                { type: 'container' },
                { type: 'text', element: 'span' },
                { type: 'button' },
                { type: 'text' },
              ],
            },
          ],
          pages: [{ name: 'Home', path: '/', components: [{ component: 'multi-type', vars: {} }] }],
        })

        // WHEN: each child has type property
        await page.goto('/')

        // THEN: it should render child element based on type
        const component = page.locator('[data-testid="component-multi-type"]')
        await expect(component.locator('[data-testid="child-0"]')).toBeVisible()
        await expect(component.locator('[data-testid="child-1"]')).toBeVisible()
        await expect(component.locator('[data-testid="child-2"]')).toBeVisible()
        await expect(component.locator('[data-testid="child-3"]')).toBeVisible()
      }
    )

    test(
      'APP-COMPONENTS-CHILDREN-003: should render child with specified properties and attributes',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: child with props
        await startServerWithSchema({
          name: 'test-app',
          components: [
            {
              name: 'props-test',
              type: 'container',
              children: [
                {
                  type: 'container',
                  props: { className: 'card-header', id: 'header-1', ariaLabel: 'Card header' },
                },
              ],
            },
          ],
          pages: [{ name: 'Home', path: '/', components: [{ component: 'props-test', vars: {} }] }],
        })

        // WHEN: child has props referencing component-props.schema.json
        await page.goto('/')

        // THEN: it should render child with specified properties and attributes
        const child = page.locator('[data-testid="child-0"]')
        await expect(child).toHaveClass(/card-header/)
        await expect(child).toHaveAttribute('id', 'header-1')
        await expect(child).toHaveAttribute('aria-label', 'Card header')
      }
    )

    test(
      'APP-COMPONENTS-CHILDREN-004: should render unlimited nesting depth in DOM tree',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: child with recursive children
        await startServerWithSchema({
          name: 'test-app',
          components: [
            {
              name: 'nested-list',
              type: 'list',
              children: [
                {
                  type: 'item',
                  content: 'Level 1',
                  children: [
                    {
                      type: 'list',
                      children: [
                        {
                          type: 'item',
                          content: 'Level 2',
                          children: [
                            {
                              type: 'list',
                              children: [{ type: 'item', content: 'Level 3' }],
                            },
                          ],
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
          pages: [
            { name: 'Home', path: '/', components: [{ component: 'nested-list', vars: {} }] },
          ],
        })

        // WHEN: child has children property with self-reference (#)
        await page.goto('/')

        // THEN: it should render unlimited nesting depth in DOM tree
        const list = page.locator('[data-testid="component-nested-list"]')
        await expect(list.locator('li').first()).toContainText('Level 1')
        await expect(list.locator('li li').first()).toContainText('Level 2')
        await expect(list.locator('li li li').first()).toContainText('Level 3')
      }
    )

    test(
      'APP-COMPONENTS-CHILDREN-005: should render child with substituted text content',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: child with content
        await startServerWithSchema({
          name: 'test-app',
          components: [
            {
              name: 'labeled-input',
              type: 'container',
              children: [
                {
                  type: 'text',
                  props: { level: 'label', 'data-testid': 'label' },
                  content: '$label',
                },
                { type: 'input', props: { placeholder: '$placeholder' } },
              ],
            },
          ],
          pages: [
            {
              name: 'home',
              path: '/',
              components: [
                {
                  component: 'labeled-input',
                  vars: { label: 'Email Address', placeholder: 'Enter your email' },
                },
              ],
            },
          ],
        })

        // WHEN: child has content string with $variable support
        await page.goto('/')

        // THEN: it should render child with substituted text content
        await expect(page.locator('[data-testid="label"]')).toHaveText('Email Address')
        await expect(page.locator('input')).toHaveAttribute('placeholder', 'Enter your email')
      }
    )

    test(
      'APP-COMPONENTS-CHILDREN-006: should render composite UI pattern with all child elements',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: children for component composition
        await startServerWithSchema({
          name: 'test-app',
          components: [
            {
              name: 'pricing-card',
              type: 'container',
              children: [
                {
                  type: 'container',
                  props: { className: 'card-header' },
                  children: [
                    { type: 'text', element: 'h3', content: '$plan' },
                    { type: 'text', element: 'p', content: '$price' },
                  ],
                },
                {
                  type: 'list',
                  props: { className: 'features' },
                  children: [
                    { type: 'item', content: '$feature1' },
                    { type: 'item', content: '$feature2' },
                  ],
                },
                { type: 'button', content: '$cta' },
              ],
            },
          ],
          pages: [
            {
              name: 'home',
              path: '/',
              components: [
                {
                  component: 'pricing-card',
                  vars: {
                    plan: 'Pro',
                    price: '$49/mo',
                    feature1: 'Unlimited users',
                    feature2: '24/7 support',
                    cta: 'Get Started',
                  },
                },
              ],
            },
          ],
        })

        // WHEN: multiple children create complex structure
        await page.goto('/')

        // THEN: it should render composite UI pattern with all child elements
        await expect(page.locator('h3')).toHaveText('Pro')
        await expect(page.locator('p')).toHaveText('$49/mo')
        await expect(page.locator('button')).toHaveText('Get Started')
      }
    )

    test(
      'APP-COMPONENTS-CHILDREN-007: should render SVG icon with substituted name and color',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: icon child example
        await startServerWithSchema({
          name: 'test-app',
          components: [
            {
              name: 'badge-with-icon',
              type: 'container',
              children: [{ type: 'icon', props: { name: '$icon', color: '$color' } }],
            },
          ],
          pages: [
            {
              name: 'home',
              path: '/',
              components: [
                { component: 'badge-with-icon', vars: { icon: 'check-circle', color: 'green' } },
              ],
            },
          ],
        })

        // WHEN: child has type 'icon' with props containing $icon and $color variables
        await page.goto('/')

        // THEN: it should render SVG icon with substituted name and color
        await expect(page.locator('[data-testid="icon-check-circle"]')).toBeVisible()
        await expect(page.locator('[data-testid="icon-check-circle"]')).toHaveAttribute(
          'data-color',
          'green'
        )
      }
    )

    test(
      'APP-COMPONENTS-CHILDREN-008: should render text element with substituted content',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: text child example
        await startServerWithSchema({
          name: 'test-app',
          components: [
            {
              name: 'simple-message',
              type: 'container',
              children: [{ type: 'text', content: '$message' }],
            },
          ],
          pages: [
            {
              name: 'Home',
              path: '/',
              components: [
                {
                  component: 'simple-message',
                  vars: { message: 'Welcome back!' },
                },
              ],
            },
          ],
        })

        // WHEN: child has type 'text' with content
        await page.goto('/')

        // THEN: it should render text element with content
        await expect(page.locator('[data-testid="component-simple-message"]')).toContainText(
          'Welcome back!'
        )
      }
    )

    test(
      'APP-COMPONENTS-CHILDREN-009: should render all children with substituted values throughout tree',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: children with nested structure
        await startServerWithSchema({
          name: 'test-app',
          components: [
            {
              name: 'alert-card',
              type: 'container',
              props: { className: 'alert-$alertType' },
              children: [
                { type: 'icon', props: { name: '$icon', className: 'text-$iconColor-500' } },
                {
                  type: 'container',
                  children: [
                    { type: 'text', element: 'h4', content: '$title' },
                    { type: 'text', content: '$message' },
                  ],
                },
              ],
            },
          ],
          pages: [
            {
              name: 'home',
              path: '/',
              components: [
                {
                  component: 'alert-card',
                  vars: {
                    alertType: 'success',
                    icon: 'check',
                    iconColor: 'green',
                    title: 'Success!',
                    message: 'Operation completed',
                  },
                },
              ],
            },
          ],
        })

        // WHEN: children contain nested structure
        await page.goto('/')

        // THEN: it should render all children with substituted values throughout tree
        const card = page.locator('[data-testid="component-alert-card"]')
        await expect(card).toHaveClass(/alert-success/)
        await expect(page.locator('h4')).toHaveText('Success!')
      }
    )

    test(
      'APP-COMPONENTS-CHILDREN-010: should render hierarchical DOM tree with proper nesting',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: children for UI tree structure
        await startServerWithSchema({
          name: 'test-app',
          components: [
            {
              name: 'page-section',
              type: 'container',
              children: [
                {
                  type: 'container',
                  props: { className: 'container' },
                  children: [
                    {
                      type: 'container',
                      props: { className: 'row' },
                      children: [
                        {
                          type: 'container',
                          props: { className: 'col' },
                          content: '$content',
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
          pages: [
            {
              name: 'Home',
              path: '/',
              components: [{ component: 'page-section', vars: { content: 'Content here' } }],
            },
          ],
        })

        // WHEN: children array defines parent-child relationships
        await page.goto('/')

        // THEN: it should render hierarchical DOM tree with proper nesting
        const section = page.locator('[data-testid="component-page-section"]')
        await expect(section.locator('.container .row .col')).toHaveText('Content here')
      }
    )
  })

  // ============================================================================
  // SUB-STORY: Language Switcher
  // ============================================================================

  test.describe('Language Switcher', () => {
    test(
      'APP-COMPONENTS-LANGUAGE-SWITCHER-001: should render a dropdown menu with all supported languages',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a language-switcher component with dropdown variant
        await startServerWithSchema({
          name: 'test-app',
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English' },
              { code: 'fr', locale: 'fr-FR', label: 'Français' },
              { code: 'es', locale: 'es-ES', label: 'Español' },
            ],
          },
          components: [
            {
              name: 'language-switcher',
              type: 'language-switcher',
              props: {
                variant: 'dropdown',
              },
            },
          ],
          pages: [
            {
              name: 'Home',
              path: '/',
              meta: { lang: 'en-US', title: 'Test', description: 'Test' },
              components: [{ component: 'language-switcher' }],
            },
          ],
        })

        // WHEN: variant is set to dropdown
        await page.goto('/')

        // THEN: it should render a dropdown menu with all supported languages
        const switcher = page.locator('[data-testid="language-switcher"]')
        await expect(switcher).toBeVisible()

        // Click button to open dropdown (SSR + vanilla JS architecture)
        await page.locator('[data-testid="language-switcher-button"]').click()

        // THEN: assertion
        await expect(page.locator('[data-testid="language-option-en-US"]')).toBeVisible()
        await expect(page.locator('[data-testid="language-option-fr-FR"]')).toBeVisible()
        await expect(page.locator('[data-testid="language-option-es-ES"]')).toBeVisible()
      }
    )

    test(
      'APP-COMPONENTS-LANGUAGE-SWITCHER-002: should display flag emojis next to language labels',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a language-switcher component with showFlags enabled
        await startServerWithSchema({
          name: 'test-app',
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English', flag: '🇺🇸' },
              { code: 'fr', locale: 'fr-FR', label: 'Français', flag: '🇫🇷' },
            ],
          },
          components: [
            {
              name: 'language-switcher',
              type: 'language-switcher',
              props: {
                variant: 'inline',
                showFlags: true,
              },
            },
          ],
          pages: [
            {
              name: 'Home',
              path: '/',
              meta: { lang: 'en-US', title: 'Test', description: 'Test' },
              components: [{ component: 'language-switcher' }],
            },
          ],
        })

        // WHEN: showFlags is set to true
        await page.goto('/')

        // THEN: it should display flag emojis next to language labels
        const enOption = page.locator('[data-testid="language-option-en-US"]')
        await expect(enOption).toContainText('🇺🇸')
        await expect(enOption).toContainText('English')

        const frOption = page.locator('[data-testid="language-option-fr-FR"]')
        // THEN: assertion
        await expect(frOption).toContainText('🇫🇷')
        await expect(frOption).toContainText('Français')
      }
    )

    test(
      'APP-COMPONENTS-LANGUAGE-SWITCHER-003: should use default variant (dropdown) and no flags',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a language-switcher component with minimal configuration
        await startServerWithSchema({
          name: 'test-app',
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English' },
              { code: 'fr', locale: 'fr-FR', label: 'Français' },
            ],
          },
          components: [
            {
              name: 'language-switcher',
              type: 'language-switcher',
            },
          ],
          pages: [
            {
              name: 'Home',
              path: '/',
              meta: { lang: 'en-US', title: 'Test', description: 'Test' },
              components: [{ component: 'language-switcher' }],
            },
          ],
        })

        // WHEN: only required properties are provided
        await page.goto('/')

        // THEN: it should use default variant (dropdown) and no flags
        const switcher = page.locator('[data-testid="language-switcher"]')
        await expect(switcher).toBeVisible()
        await expect(switcher).toHaveAttribute('data-variant', 'dropdown')

        // Verify no flag emojis are displayed
        const enOption = page.locator('[data-testid="language-option-en-US"]')
        // THEN: assertion
        await expect(enOption).toContainText('English')
        await expect(enOption).not.toContainText('🇺🇸')
      }
    )

    test(
      'APP-COMPONENTS-LANGUAGE-SWITCHER-004: should expose the fallback language as an attribute and never print it',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a two-language landing page whose header carries the switcher,
        // with English declared as the fallback language
        await startServerWithSchema(roasteryLandingSchema)

        // WHEN: a visitor opens the landing page
        await page.goto('/')

        // THEN: the switcher names the active language (positive control)...
        const switcher = page.locator('[data-testid="language-switcher"]')
        await expect(page.locator('[data-testid="current-language"]')).toHaveText('English')

        // ...prints no fallback line under itself...
        await expect(switcher).not.toContainText('Fallback')

        // ...AND exposes the fallback language to scripts and styles as an attribute
        await expect(switcher).toHaveAttribute('data-fallback-language', 'en')
      }
    )

    test(
      'APP-COMPONENTS-LANGUAGE-SWITCHER-005: should open a menu whose options carry the design system option chrome',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: the same two-language landing page
        await startServerWithSchema(roasteryLandingSchema)
        await page.goto('/')

        // WHEN: the visitor opens the switcher
        await page.locator('[data-testid="language-switcher-button"]').click()
        const dropdown = page.locator('[data-language-dropdown]')
        await expect(dropdown).toBeVisible()

        // THEN: the popup itself carries the popover chrome — its surface and
        // its edge bind the popover and border roles (positive control: the
        // recipe pipeline reaches this component at all)...
        await expectTokenBound(dropdown, 'background-color', POPOVER)
        await expectTokenBound(dropdown, 'border-color', BORDER)

        // ...AND every option is a full-width row of at least a 28px target (the
        // height of a shadcn/ui menu row), in
        // the foreground role, not a bare browser button
        const dropdownWidth = await dropdown.evaluate((el) => el.clientWidth)
        for (const locale of ['en-US', 'fr-FR']) {
          const option = page.locator(`[data-testid="language-option-${locale}"]`)
          await expect(option).toBeVisible()
          await expectTokenBound(option, 'color', FOREGROUND)
          const box = await option.boundingBox()
          expect(box?.height ?? 0).toBeGreaterThanOrEqual(28)
          expect(await option.evaluate((el) => el.getBoundingClientRect().width)).toBeCloseTo(
            dropdownWidth,
            0
          )
        }
      }
    )

    test(
      'APP-COMPONENTS-LANGUAGE-SWITCHER-006: with two languages, the toggle variant is one link naming the other language',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a two-language landing page whose header carries the toggle
        await startServerWithSchema(bistroToggleSchema)

        // WHEN: a visitor opens the English page
        await page.goto('/en/')

        // THEN: the switcher is one link, reading FR, with no menu; its accessible
        // name starts with the visible code and then gives the label, "FR Français",
        // so a voice-control user who says "click FR" reaches it (Label in Name)
        const switcher = page.locator('[data-testid="language-switcher"]')
        await expect(switcher).toBeVisible()
        const toFrench = switcher.getByRole('link')
        await expect(toFrench).toHaveCount(1)
        await expect(toFrench).toHaveText('FR')
        await expect(toFrench).toHaveAccessibleName('FR Français')
        await expect(toFrench).toHaveAttribute('hreflang', 'fr')
        await expect(page.locator('[data-testid="language-switcher-button"]')).toHaveCount(0)

        // WHEN: they follow it
        await toFrench.click()

        // THEN: the same page opens in French, and the toggle now leads back to
        // English, its name again starting with its visible code: "EN English"
        await expect(page).toHaveURL(/\/fr\/?$/)
        const toEnglish = page.locator('[data-testid="language-switcher"]').getByRole('link')
        await expect(toEnglish).toHaveText('EN')
        await expect(toEnglish).toHaveAccessibleName('EN English')
      }
    )

    test(
      'APP-COMPONENTS-LANGUAGE-SWITCHER-007: the toggle variant is named language-switcher, once',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: the two-language page whose header carries the toggle
        await startServerWithSchema(bistroToggleSchema)

        // WHEN: a visitor opens the English page
        await page.goto('/en/')

        // THEN (control): the header the toggle sits in is named by its type,
        // and the toggle itself is drawn
        await expect(page.locator('header[data-component-type="container"]')).toHaveCount(1)
        const switcher = page.locator('[data-testid="language-switcher"]')
        await expect(switcher).toHaveAttribute('data-variant', 'toggle')

        // AND: the toggle is the one element named language-switcher
        await expect(switcher).toHaveAttribute('data-component-type', 'language-switcher')
        await expect(page.locator('[data-component-type="language-switcher"]')).toHaveCount(1)

        // AND: the className given in its props reaches that element
        await expect(switcher).toHaveClass(/(^|\s)ml-auto(\s|$)/)
      }
    )

    test(
      'APP-COMPONENTS-LANGUAGE-SWITCHER-008: the dropdown variant is named language-switcher, once',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: the two-language landing page whose header carries the dropdown
        await startServerWithSchema(roasteryLandingSchema)

        // WHEN: a visitor opens it
        await page.goto('/')

        // THEN (control): the header the dropdown sits in is named by its type,
        // and the dropdown itself is drawn
        await expect(page.locator('header[data-component-type="container"]')).toHaveCount(1)
        const switcher = page.locator('[data-testid="language-switcher"]')
        await expect(switcher).toHaveAttribute('data-variant', 'dropdown')

        // AND: the dropdown is the one element named language-switcher
        await expect(switcher).toHaveAttribute('data-component-type', 'language-switcher')
        await expect(page.locator('[data-component-type="language-switcher"]')).toHaveCount(1)

        // AND: the className given in its props reaches that element
        await expect(switcher).toHaveClass(/(^|\s)ml-auto(\s|$)/)
      }
    )

    test(
      'APP-COMPONENTS-LANGUAGE-SWITCHER-009: the dropdown variant is drawn as a dropdown menu with an outline trigger and radio rows whose current language shows a check',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: the two-language landing page whose header carries the dropdown
        await startServerWithSchema(roasteryLandingSchema)

        // WHEN: a visitor opens the English page
        await page.goto('/')

        // THEN: the switcher names itself, and its trigger is a dropdown-menu trigger reporting the menu closed
        const switcher = page.locator('[data-testid="language-switcher"]')
        await expect(switcher).toHaveAttribute('data-slot', 'language-switcher')
        const trigger = page.locator('[data-testid="language-switcher-button"]')
        await expect(trigger).toHaveAttribute('data-slot', 'dropdown-menu-trigger')
        await expect(trigger).toHaveAttribute('aria-haspopup', 'menu')
        await expect(trigger).toHaveAttribute('aria-expanded', 'false')

        // AND: the trigger is an outline button naming the current language between a globe and a chevron
        await expect(trigger).toContainText('English')
        await expect(trigger.locator('svg[aria-hidden="true"]')).toHaveCount(2)
        await expectTokenBound(trigger, 'background-color', BACKGROUND)
        await expectTokenBound(trigger, 'border-top-color', BORDER)

        // WHEN: the visitor opens the menu
        await trigger.click()

        // THEN: the trigger reports it open, and the menu sits on the popover surface
        await expect(trigger).toHaveAttribute('aria-expanded', 'true')
        const menu = page.locator('[data-slot="dropdown-menu-content"]')
        await expect(menu).toBeVisible()
        await expect(menu).toHaveAttribute('role', 'menu')
        await expectTokenBound(menu, 'background-color', POPOVER)

        // AND: each language is a radio row, and only the current one is checked and shows a check
        const rows = menu.locator('[data-slot="dropdown-menu-radio-item"]')
        await expect(rows).toHaveCount(2)
        const english = page.locator('[data-testid="language-option-en-US"]')
        const french = page.locator('[data-testid="language-option-fr-FR"]')
        await expect(english).toHaveAttribute('data-slot', 'dropdown-menu-radio-item')
        await expect(english).toHaveAttribute('role', 'menuitemradio')
        await expect(english).toHaveAttribute('aria-checked', 'true')
        await expect(french).toHaveAttribute('aria-checked', 'false')
        await expect(
          english.locator('[data-slot="dropdown-menu-radio-item-indicator"] svg')
        ).toBeVisible()
        await expect(
          french.locator('[data-slot="dropdown-menu-radio-item-indicator"] svg')
        ).toBeHidden()

        // WHEN: the visitor presses Escape
        await page.keyboard.press('Escape')

        // THEN: the menu closes and the trigger reports it closed
        await expect(menu).toBeHidden()
        await expect(trigger).toHaveAttribute('aria-expanded', 'false')
      }
    )

    test(
      'APP-COMPONENTS-LANGUAGE-SWITCHER-011: should read the language code in the menu trigger with triggerLabel code, named code then language, the rows keeping the names',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a roastery whose compact header marks languages by code, and whose
        // shop page keeps the default menu
        await startServerWithSchema(compactHeaderSchema)

        // WHEN: a visitor opens the English home page and its scripts have run
        await page.goto('/en/')
        await page.waitForLoadState('load')

        // THEN: the trigger reads EN, and is named by the code then the language
        const trigger = page.locator('[data-testid="language-switcher-button"]')
        await expect.poll(() => shownText(trigger)).toBe('EN')
        await expect(trigger).toHaveAccessibleName('EN English')

        // WHEN: the visitor opens the menu
        await trigger.click()

        // THEN: the rows keep the language names
        await expect(page.locator('[data-testid="language-option-en-US"]')).toHaveText('English')
        await expect(page.locator('[data-testid="language-option-fr-FR"]')).toHaveText('Français')

        // WHEN: the visitor closes it again
        await page.keyboard.press('Escape')

        // THEN: the trigger still reads the code
        await expect.poll(() => shownText(trigger)).toBe('EN')

        // WHEN: a visitor opens the French home page
        await page.goto('/fr/')
        await page.waitForLoadState('load')

        // THEN: the trigger reads FR, named FR Français
        await expect.poll(() => shownText(trigger)).toBe('FR')
        await expect(trigger).toHaveAccessibleName('FR Français')

        // WHEN: a visitor opens the shop page, whose menu sets no triggerLabel
        await page.goto('/en/shop')
        await page.waitForLoadState('load')

        // THEN: its trigger reads the language name, as before
        await expect.poll(() => shownText(trigger)).toBe('English')
      }
    )

    test(
      'APP-COMPONENTS-LANGUAGE-SWITCHER-010: the toggle variant link is drawn as a button',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: the two-language page whose header carries the toggle
        await startServerWithSchema(bistroToggleSchema)

        // WHEN: a visitor opens the English page
        await page.goto('/en/')

        // THEN: the switcher names itself, and its one link carries the button name
        const switcher = page.locator('[data-testid="language-switcher"]')
        await expect(switcher).toHaveAttribute('data-slot', 'language-switcher')
        const toFrench = switcher.getByRole('link', { name: 'Français' })
        await expect(toFrench).toHaveAttribute('data-slot', 'button')

        // AND: it keeps its code as text and its hreflang
        await expect(toFrench).toHaveText('FR')
        await expect(toFrench).toHaveAttribute('hreflang', 'fr')
      }
    )
  })

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test exercising children + language-switcher workflows.
  // Hand-written (not skill-generated) — multi-server because language-switcher
  // requires `languages` config that children specs do not. We reset the
  // public schema between sub-stories so component-name collisions and stale
  // server state cannot bleed across steps.
  // Precedent: the regression of authentication/email-password-auth.
  // ============================================================================

  test(
    'APP-COMPONENTS-CHILDREN-LANG-REGRESSION: user can complete full children + language-switcher workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      const resetPublicSchema = async () => {
        await executeQuery([
          `DROP SCHEMA IF EXISTS public CASCADE`,
          `CREATE SCHEMA public`,
          `GRANT ALL ON SCHEMA public TO public`,
          `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'system' AND table_name = 'schema_checksum') THEN EXECUTE 'TRUNCATE system.schema_checksum'; END IF; END $$;`,
        ])
      }

      // ------------------------------------------------------------------
      // Sub-story: Children — single server with all child templates
      // ------------------------------------------------------------------

      await test.step('Setup: Start server with all children templates and pages', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          components: [
            {
              name: 'card',
              type: 'container',
              children: [
                { type: 'container', props: { className: 'header' } },
                { type: 'container', props: { className: 'body' } },
              ],
            },
            {
              name: 'multi-type',
              type: 'container',
              children: [
                { type: 'container' },
                { type: 'text', element: 'span' },
                { type: 'button' },
                { type: 'text' },
              ],
            },
            {
              name: 'props-test',
              type: 'container',
              children: [
                {
                  type: 'container',
                  props: { className: 'card-header', id: 'header-1', ariaLabel: 'Card header' },
                },
              ],
            },
            {
              name: 'nested-list',
              type: 'list',
              children: [
                {
                  type: 'item',
                  content: 'Level 1',
                  children: [
                    {
                      type: 'list',
                      children: [
                        {
                          type: 'item',
                          content: 'Level 2',
                          children: [
                            {
                              type: 'list',
                              children: [{ type: 'item', content: 'Level 3' }],
                            },
                          ],
                        },
                      ],
                    },
                  ],
                },
              ],
            },
            {
              name: 'labeled-input',
              type: 'container',
              children: [
                {
                  type: 'text',
                  props: { level: 'label', 'data-testid': 'label' },
                  content: '$label',
                },
                { type: 'input', props: { placeholder: '$placeholder' } },
              ],
            },
            {
              name: 'pricing-card',
              type: 'container',
              children: [
                {
                  type: 'container',
                  props: { className: 'card-header' },
                  children: [
                    { type: 'text', element: 'h3', content: '$plan' },
                    { type: 'text', element: 'p', content: '$price' },
                  ],
                },
                {
                  type: 'list',
                  props: { className: 'features' },
                  children: [
                    { type: 'item', content: '$feature1' },
                    { type: 'item', content: '$feature2' },
                  ],
                },
                { type: 'button', content: '$cta' },
              ],
            },
            {
              name: 'badge-with-icon',
              type: 'container',
              children: [{ type: 'icon', props: { name: '$icon', color: '$color' } }],
            },
            {
              name: 'simple-message',
              type: 'container',
              children: [{ type: 'text', content: '$message' }],
            },
            {
              name: 'alert-card',
              type: 'container',
              props: { className: 'alert-$alertType' },
              children: [
                { type: 'icon', props: { name: '$icon', className: 'text-$iconColor-500' } },
                {
                  type: 'container',
                  children: [
                    { type: 'text', element: 'h4', content: '$title' },
                    { type: 'text', content: '$message' },
                  ],
                },
              ],
            },
            {
              name: 'page-section',
              type: 'container',
              children: [
                {
                  type: 'container',
                  props: { className: 'container' },
                  children: [
                    {
                      type: 'container',
                      props: { className: 'row' },
                      children: [
                        {
                          type: 'container',
                          props: { className: 'col' },
                          content: '$content',
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
          pages: [
            { name: 'Step1', path: '/step1', components: [{ component: 'card', vars: {} }] },
            { name: 'Step2', path: '/step2', components: [{ component: 'multi-type', vars: {} }] },
            { name: 'Step3', path: '/step3', components: [{ component: 'props-test', vars: {} }] },
            { name: 'Step4', path: '/step4', components: [{ component: 'nested-list', vars: {} }] },
            {
              name: 'Step5',
              path: '/step5',
              components: [
                {
                  component: 'labeled-input',
                  vars: { label: 'Email Address', placeholder: 'Enter your email' },
                },
              ],
            },
            {
              name: 'Step6',
              path: '/step6',
              components: [
                {
                  component: 'pricing-card',
                  vars: {
                    plan: 'Pro',
                    price: '$49/mo',
                    feature1: 'Unlimited users',
                    feature2: '24/7 support',
                    cta: 'Get Started',
                  },
                },
              ],
            },
            {
              name: 'Step7',
              path: '/step7',
              components: [
                { component: 'badge-with-icon', vars: { icon: 'check-circle', color: 'green' } },
              ],
            },
            {
              name: 'Step8',
              path: '/step8',
              components: [{ component: 'simple-message', vars: { message: 'Welcome back!' } }],
            },
            {
              name: 'Step9',
              path: '/step9',
              components: [
                {
                  component: 'alert-card',
                  vars: {
                    alertType: 'success',
                    icon: 'check',
                    iconColor: 'green',
                    title: 'Success!',
                    message: 'Operation completed',
                  },
                },
              ],
            },
            {
              name: 'Step10',
              path: '/step10',
              components: [{ component: 'page-section', vars: { content: 'Content here' } }],
            },
          ],
        })
      })

      await test.step('APP-COMPONENTS-CHILDREN-001: Renders nested component structure in DOM', async () => {
        await page.goto('/step1')
        const card = page.locator('[data-testid="component-card"]')
        await expect(card.locator('div.header')).toBeVisible()
        await expect(card.locator('div.body')).toBeVisible()
      })

      await test.step('APP-COMPONENTS-CHILDREN-002: Renders child element based on type', async () => {
        await page.goto('/step2')
        const component = page.locator('[data-testid="component-multi-type"]')
        await expect(component.locator('[data-testid="child-0"]')).toBeVisible()
        await expect(component.locator('[data-testid="child-1"]')).toBeVisible()
        await expect(component.locator('[data-testid="child-2"]')).toBeVisible()
        await expect(component.locator('[data-testid="child-3"]')).toBeVisible()
      })

      await test.step('APP-COMPONENTS-CHILDREN-003: Renders child with specified properties and attributes', async () => {
        await page.goto('/step3')
        const child = page.locator('[data-testid="child-0"]')
        await expect(child).toHaveClass(/card-header/)
        await expect(child).toHaveAttribute('id', 'header-1')
        await expect(child).toHaveAttribute('aria-label', 'Card header')
      })

      await test.step('APP-COMPONENTS-CHILDREN-004: Renders unlimited nesting depth in DOM tree', async () => {
        await page.goto('/step4')
        const list = page.locator('[data-testid="component-nested-list"]')
        await expect(list.locator('li').first()).toContainText('Level 1')
        await expect(list.locator('li li').first()).toContainText('Level 2')
        await expect(list.locator('li li li').first()).toContainText('Level 3')
      })

      await test.step('APP-COMPONENTS-CHILDREN-005: Renders child with substituted text content', async () => {
        await page.goto('/step5')
        await expect(page.locator('[data-testid="label"]')).toHaveText('Email Address')
        await expect(page.locator('input')).toHaveAttribute('placeholder', 'Enter your email')
      })

      await test.step('APP-COMPONENTS-CHILDREN-006: Renders composite UI pattern with all child elements', async () => {
        await page.goto('/step6')
        await expect(page.locator('h3')).toHaveText('Pro')
        await expect(page.locator('p')).toHaveText('$49/mo')
        await expect(page.locator('button')).toHaveText('Get Started')
      })

      await test.step('APP-COMPONENTS-CHILDREN-007: Renders SVG icon with substituted name and color', async () => {
        await page.goto('/step7')
        await expect(page.locator('[data-testid="icon-check-circle"]')).toBeVisible()
        await expect(page.locator('[data-testid="icon-check-circle"]')).toHaveAttribute(
          'data-color',
          'green'
        )
      })

      await test.step('APP-COMPONENTS-CHILDREN-008: Renders text element with substituted content', async () => {
        await page.goto('/step8')
        await expect(page.locator('[data-testid="component-simple-message"]')).toContainText(
          'Welcome back!'
        )
      })

      await test.step('APP-COMPONENTS-CHILDREN-009: Renders all children with substituted values throughout tree', async () => {
        await page.goto('/step9')
        const card = page.locator('[data-testid="component-alert-card"]')
        await expect(card).toHaveClass(/alert-success/)
        await expect(page.locator('h4')).toHaveText('Success!')
      })

      await test.step('APP-COMPONENTS-CHILDREN-010: Renders hierarchical DOM tree with proper nesting', async () => {
        await page.goto('/step10')
        const section = page.locator('[data-testid="component-page-section"]')
        await expect(section.locator('.container .row .col')).toHaveText('Content here')
      })

      // ------------------------------------------------------------------
      // Sub-story: Language Switcher — fresh server with languages config
      // ------------------------------------------------------------------

      await test.step('Setup: Restart server with languages config for dropdown variant', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English' },
              { code: 'fr', locale: 'fr-FR', label: 'Français' },
              { code: 'es', locale: 'es-ES', label: 'Español' },
            ],
          },
          components: [
            {
              name: 'language-switcher',
              type: 'language-switcher',
              props: { variant: 'dropdown' },
            },
          ],
          pages: [
            {
              name: 'Home',
              path: '/',
              meta: { lang: 'en-US', title: 'Test', description: 'Test' },
              components: [{ component: 'language-switcher' }],
            },
          ],
        })
      })

      await test.step('APP-COMPONENTS-LANGUAGE-SWITCHER-001: Render dropdown menu with all supported languages', async () => {
        await page.goto('/')
        const switcher = page.locator('[data-testid="language-switcher"]')
        await expect(switcher).toBeVisible()
        await page.locator('[data-testid="language-switcher-button"]').click()
        await expect(page.locator('[data-testid="language-option-en-US"]')).toBeVisible()
        await expect(page.locator('[data-testid="language-option-fr-FR"]')).toBeVisible()
        await expect(page.locator('[data-testid="language-option-es-ES"]')).toBeVisible()
      })

      await test.step('Setup: Restart server with inline + showFlags variant', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English', flag: '🇺🇸' },
              { code: 'fr', locale: 'fr-FR', label: 'Français', flag: '🇫🇷' },
            ],
          },
          components: [
            {
              name: 'language-switcher',
              type: 'language-switcher',
              props: { variant: 'inline', showFlags: true },
            },
          ],
          pages: [
            {
              name: 'Home',
              path: '/',
              meta: { lang: 'en-US', title: 'Test', description: 'Test' },
              components: [{ component: 'language-switcher' }],
            },
          ],
        })
      })

      await test.step('APP-COMPONENTS-LANGUAGE-SWITCHER-002: Display flag emojis next to language labels', async () => {
        await page.goto('/')
        const enOption = page.locator('[data-testid="language-option-en-US"]')
        await expect(enOption).toContainText('🇺🇸')
        await expect(enOption).toContainText('English')
        const frOption = page.locator('[data-testid="language-option-fr-FR"]')
        await expect(frOption).toContainText('🇫🇷')
        await expect(frOption).toContainText('Français')
      })

      await test.step('Setup: Restart server with minimal language-switcher config (defaults)', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English' },
              { code: 'fr', locale: 'fr-FR', label: 'Français' },
            ],
          },
          components: [
            {
              name: 'language-switcher',
              type: 'language-switcher',
            },
          ],
          pages: [
            {
              name: 'Home',
              path: '/',
              meta: { lang: 'en-US', title: 'Test', description: 'Test' },
              components: [{ component: 'language-switcher' }],
            },
          ],
        })
      })

      await test.step('APP-COMPONENTS-LANGUAGE-SWITCHER-003: Use default variant (dropdown) and no flags', async () => {
        await page.goto('/')
        const switcher = page.locator('[data-testid="language-switcher"]')
        await expect(switcher).toBeVisible()
        await expect(switcher).toHaveAttribute('data-variant', 'dropdown')
        const enOption = page.locator('[data-testid="language-option-en-US"]')
        await expect(enOption).toContainText('English')
        await expect(enOption).not.toContainText('🇺🇸')
      })

      {
        await test.step('APP-COMPONENTS-LANGUAGE-SWITCHER-CHROME-REGRESSION: a visitor opens a styled language menu that prints no fallback line — Setup: start the two-language landing page', async () => {
          await startServerWithSchema(roasteryLandingSchema, { freshDatabase: true })
          await page.goto('/')
        })

        await test.step('APP-COMPONENTS-LANGUAGE-SWITCHER-004: the fallback language is an attribute, never printed', async () => {
          const switcher = page.locator('[data-testid="language-switcher"]')
          await expect(page.locator('[data-testid="current-language"]')).toHaveText('English')
          await expect(switcher).not.toContainText('Fallback')
          await expect(switcher).toHaveAttribute('data-fallback-language', 'en')
        })

        await test.step('APP-COMPONENTS-LANGUAGE-SWITCHER-005: the menu options carry the option chrome', async () => {
          await page.locator('[data-testid="language-switcher-button"]').click()
          const dropdown = page.locator('[data-language-dropdown]')
          await expect(dropdown).toBeVisible()
          await expectTokenBound(dropdown, 'background-color', POPOVER)
          await expectTokenBound(dropdown, 'border-color', BORDER)
          const dropdownWidth = await dropdown.evaluate((el) => el.clientWidth)
          for (const locale of ['en-US', 'fr-FR']) {
            const option = page.locator(`[data-testid="language-option-${locale}"]`)
            await expectTokenBound(option, 'color', FOREGROUND)
            const box = await option.boundingBox()
            expect(box?.height ?? 0).toBeGreaterThanOrEqual(28)
            expect(await option.evaluate((el) => el.getBoundingClientRect().width)).toBeCloseTo(
              dropdownWidth,
              0
            )
          }
        })

        await test.step('APP-COMPONENTS-LANGUAGE-SWITCHER-008: the dropdown is named language-switcher, once', async () => {
          await startServerWithSchema(roasteryLandingSchema, { reuseIfSame: true })
          await page.goto('/')
          const switcher = page.locator('[data-testid="language-switcher"]')
          await expect(switcher).toHaveAttribute('data-variant', 'dropdown')
          await expect(switcher).toHaveAttribute('data-component-type', 'language-switcher')
          await expect(page.locator('[data-component-type="language-switcher"]')).toHaveCount(1)
          await expect(switcher).toHaveClass(/(^|\s)ml-auto(\s|$)/)
        })

        await test.step('APP-COMPONENTS-LANGUAGE-SWITCHER-009: the dropdown is a dropdown menu whose current language shows a check', async () => {
          const trigger = page.locator('[data-testid="language-switcher-button"]')
          await expect(trigger).toHaveAttribute('data-slot', 'dropdown-menu-trigger')
          await trigger.click()
          await expect(trigger).toHaveAttribute('aria-expanded', 'true')
          const english = page.locator('[data-testid="language-option-en-US"]')
          await expect(english).toHaveAttribute('role', 'menuitemradio')
          await expect(english).toHaveAttribute('aria-checked', 'true')
          await expect(
            english.locator('[data-slot="dropdown-menu-radio-item-indicator"] svg')
          ).toBeVisible()
          await page.keyboard.press('Escape')
          await expect(trigger).toHaveAttribute('aria-expanded', 'false')
        })
      }

      {
        await test.step('APP-COMPONENTS-LANGUAGE-SWITCHER-TOGGLE-REGRESSION: a visitor switches a two-language page with one click', async () => {
          await startServerWithSchema(bistroToggleSchema, { freshDatabase: true })
        })

        await test.step('APP-COMPONENTS-LANGUAGE-SWITCHER-006: FR opens the French page', async () => {
          await page.goto('/en/')
          await page
            .locator('[data-testid="language-switcher"]')
            .getByRole('link', { name: 'Français' })
            .click()
          await expect(page).toHaveURL(/\/fr\/?$/)
        })
      }

      {
        await test.step('APP-COMPONENTS-LANGUAGE-SWITCHER-TOGGLE-REGRESSION-2: each switcher variant is named language-switcher, once — APP-COMPONENTS-LANGUAGE-SWITCHER-007: the toggle is named language-switcher, once', async () => {
          await startServerWithSchema(bistroToggleSchema, { freshDatabase: true })
          await page.goto('/en/')
          const switcher = page.locator('[data-testid="language-switcher"]')
          await expect(switcher).toHaveAttribute('data-variant', 'toggle')
          await expect(switcher).toHaveAttribute('data-component-type', 'language-switcher')
          await expect(page.locator('[data-component-type="language-switcher"]')).toHaveCount(1)
          await expect(switcher).toHaveClass(/(^|\s)ml-auto(\s|$)/)
        })

        await test.step('APP-COMPONENTS-LANGUAGE-SWITCHER-010: the toggle link is a button', async () => {
          await startServerWithSchema(bistroToggleSchema, { reuseIfSame: true })
          await page.goto('/en/')
          await expect(
            page
              .locator('[data-testid="language-switcher"]')
              .getByRole('link', { name: 'Français' })
          ).toHaveAttribute('data-slot', 'button')
        })
      }

      await test.step('APP-COMPONENTS-LANGUAGE-SWITCHER-011: the menu trigger reads the language code, named code then language', async () => {
        await startServerWithSchema(compactHeaderSchema, { freshDatabase: true })
        await page.goto('/en/')
        await page.waitForLoadState('load')
        const trigger = page.locator('[data-testid="language-switcher-button"]')
        await expect.poll(() => shownText(trigger)).toBe('EN')
        await expect(trigger).toHaveAccessibleName('EN English')
        await trigger.click()
        await expect(page.locator('[data-testid="language-option-en-US"]')).toHaveText('English')
        await expect(page.locator('[data-testid="language-option-fr-FR"]')).toHaveText('Français')
        await page.keyboard.press('Escape')
        await expect.poll(() => shownText(trigger)).toBe('EN')
        await page.goto('/fr/')
        await page.waitForLoadState('load')
        await expect.poll(() => shownText(trigger)).toBe('FR')
        await expect(trigger).toHaveAccessibleName('FR Français')
        await page.goto('/en/shop')
        await page.waitForLoadState('load')
        await expect.poll(() => shownText(trigger)).toBe('English')
      })
    }
  )
})
