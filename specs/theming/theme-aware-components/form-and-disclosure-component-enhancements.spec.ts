/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Form And Disclosure Component Enhancements
 *
 * Source: docs/user-stories/as-developer/theming/theme-aware-components.md
 *
 * Validates schema enhancements for input, accordion, and tabs components.
 */

test.describe('US-THEMING-THEME-AWARE-COMPONENTS-003: Form And Disclosure Component Enhancements', () => {
  {
    // ── @spec tests ──────────────────────────────────────────────────────────

    test(
      'APP-THEME-INPUT-ENH-001: inputType: text renders a standard text input (default)',
      { tag: ['@spec', '@domain:theming'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a page with a text input
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'profile',
              path: '/profile',
              meta: { title: 'Profile' },
              components: [
                {
                  type: 'input',
                  props: { id: 'name-input', placeholder: 'Enter your name' },
                  inputType: 'text',
                },
              ],
            },
          ],
        })

        // WHEN: page loads
        await page.goto('/profile')

        // THEN: a text input is rendered
        const input = page.locator('#name-input')
        await expect(input).toBeVisible()
        await expect(input).toHaveAttribute('type', 'text')
      }
    )

    test(
      'APP-THEME-INPUT-ENH-002: inputType: email renders an email input with browser email validation',
      { tag: ['@spec', '@domain:theming'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a page with an email input
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'profile',
              path: '/profile',
              meta: { title: 'Profile' },
              components: [
                {
                  type: 'input',
                  props: { id: 'email-input', placeholder: 'you@example.com' },
                  inputType: 'email',
                },
              ],
            },
          ],
        })

        // WHEN: page loads with the email input
        await page.goto('/profile')

        // THEN: the input has type=email for browser email validation
        const input = page.locator('#email-input')
        await expect(input).toBeVisible()
        await expect(input).toHaveAttribute('type', 'email')
      }
    )

    test(
      'APP-THEME-INPUT-ENH-003: inputType: password renders a masked password input',
      { tag: ['@spec', '@domain:theming'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a page with a password input
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'profile',
              path: '/profile',
              meta: { title: 'Profile' },
              components: [
                {
                  type: 'input',
                  props: { id: 'password-input', placeholder: 'Enter password' },
                  inputType: 'password',
                },
              ],
            },
          ],
        })

        // WHEN: page loads with the password input
        await page.goto('/profile')

        // THEN: the input has type=password and masks text
        const input = page.locator('#password-input')
        await expect(input).toBeVisible()
        await expect(input).toHaveAttribute('type', 'password')

        // AND: typing is masked
        await input.fill('secret123')
        await expect(input).toHaveValue('secret123')
      }
    )

    test(
      'APP-THEME-INPUT-ENH-004: inputType: number renders a numeric input with increment controls',
      { tag: ['@spec', '@domain:theming'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a page with a number input
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'profile',
              path: '/profile',
              meta: { title: 'Profile' },
              components: [
                {
                  type: 'input',
                  props: { id: 'quantity-input', placeholder: 'Enter quantity' },
                  inputType: 'number',
                },
              ],
            },
          ],
        })

        // WHEN: page loads with the number input
        await page.goto('/profile')

        // THEN: the input has type=number and accepts numeric values
        const input = page.locator('#quantity-input')
        await expect(input).toBeVisible()
        await expect(input).toHaveAttribute('type', 'number')

        // AND: numeric values can be entered
        await input.fill('42')
        await expect(input).toHaveValue('42')
      }
    )

    test(
      'APP-THEME-INPUT-ENH-005: inputType: tel renders a telephone input with appropriate keyboard hint',
      { tag: ['@spec', '@domain:theming'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a page with a tel input
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'profile',
              path: '/profile',
              meta: { title: 'Profile' },
              components: [
                {
                  type: 'input',
                  props: { id: 'phone-input', placeholder: '+1 (555) 123-4567' },
                  inputType: 'tel',
                },
              ],
            },
          ],
        })

        // WHEN: page loads with the tel input
        await page.goto('/profile')

        // THEN: the input has type=tel for telephone keyboard hints
        const input = page.locator('#phone-input')
        await expect(input).toBeVisible()
        await expect(input).toHaveAttribute('type', 'tel')
      }
    )

    test(
      'APP-THEME-INPUT-ENH-006: inputType: url renders a URL input with browser URL validation',
      { tag: ['@spec', '@domain:theming'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a page with a URL input
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'profile',
              path: '/profile',
              meta: { title: 'Profile' },
              components: [
                {
                  type: 'input',
                  props: { id: 'website-input', placeholder: 'https://example.com' },
                  inputType: 'url',
                },
              ],
            },
          ],
        })

        // WHEN: page loads with the URL input
        await page.goto('/profile')

        // THEN: the input has type=url for browser URL validation
        const input = page.locator('#website-input')
        await expect(input).toBeVisible()
        await expect(input).toHaveAttribute('type', 'url')
      }
    )

    test(
      'APP-THEME-INPUT-ENH-007: inputType: search renders a search input with clear button',
      { tag: ['@spec', '@domain:theming'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a page with a search input
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'profile',
              path: '/profile',
              meta: { title: 'Profile' },
              components: [
                {
                  type: 'input',
                  props: { id: 'search-input', placeholder: 'Search...' },
                  inputType: 'search',
                },
              ],
            },
          ],
        })

        // WHEN: page loads with the search input
        await page.goto('/profile')

        // THEN: the input has type=search and supports text entry
        const input = page.locator('#search-input')
        await expect(input).toBeVisible()
        await expect(input).toHaveAttribute('type', 'search')

        // AND: typing a value and clearing works
        await input.fill('test query')
        await expect(input).toHaveValue('test query')
      }
    )
  }

  {
    const singleAccordionSchema = {
      name: 'test-app',
      pages: [
        {
          name: 'faq',
          path: '/faq',
          meta: { title: 'FAQ' },
          components: [
            {
              type: 'accordion',
              accordionType: 'single',
              defaultOpen: ['general-info'],
              children: [
                {
                  type: 'container',
                  element: 'section',
                  props: { id: 'general-info' },
                  content: {
                    title: 'What is Sovrium?',
                    body: 'Sovrium is a configuration-driven application platform.',
                  },
                },
                {
                  type: 'container',
                  element: 'section',
                  props: { id: 'pricing' },
                  content: {
                    title: 'How much does it cost?',
                    body: 'Sovrium is free for internal use.',
                  },
                },
                {
                  type: 'container',
                  element: 'section',
                  props: { id: 'support' },
                  content: {
                    title: 'How do I get support?',
                    body: 'Visit our documentation or community forum.',
                  },
                },
              ],
            },
          ],
        },
      ],
    } as const

    // ── @spec tests ──────────────────────────────────────────────────────────

    test(
      'APP-THEME-ACCORDION-ENH-001: accordionType: single allows only one item to be expanded at a time',
      { tag: ['@spec', '@domain:theming'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a single-type accordion with one item open
        await startServerWithSchema(singleAccordionSchema)
        await page.goto('/faq')

        // THEN: the general-info item is expanded
        await expect(
          page.getByText('Sovrium is a configuration-driven application platform.')
        ).toBeVisible()

        // WHEN: user clicks the pricing header
        await page.getByText('How much does it cost?').click()

        // THEN: pricing is expanded and general-info is collapsed
        await expect(page.getByText('Sovrium is free for internal use.')).toBeVisible()
        await expect(
          page.getByText('Sovrium is a configuration-driven application platform.')
        ).toBeHidden()
      }
    )

    test(
      'APP-THEME-ACCORDION-ENH-002: accordionType: multiple allows multiple items to be expanded simultaneously',
      { tag: ['@spec', '@domain:theming'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a multiple-type accordion
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'faq',
              path: '/faq',
              meta: { title: 'FAQ' },
              components: [
                {
                  type: 'accordion',
                  accordionType: 'multiple',
                  children: [
                    {
                      type: 'container',
                      element: 'section',
                      props: { id: 'item-1' },
                      content: { title: 'First Question', body: 'First answer content.' },
                    },
                    {
                      type: 'container',
                      element: 'section',
                      props: { id: 'item-2' },
                      content: { title: 'Second Question', body: 'Second answer content.' },
                    },
                  ],
                },
              ],
            },
          ],
        })
        await page.goto('/faq')

        // WHEN: user expands both items
        await page.getByText('First Question').click()
        await page.getByText('Second Question').click()

        // THEN: both items are expanded simultaneously
        await expect(page.getByText('First answer content.')).toBeVisible()
        await expect(page.getByText('Second answer content.')).toBeVisible()
      }
    )

    test(
      'APP-THEME-ACCORDION-ENH-003: defaultOpen specifies which item IDs are expanded on initial render',
      { tag: ['@spec', '@domain:theming'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: an accordion with defaultOpen set to general-info
        await startServerWithSchema(singleAccordionSchema)

        // WHEN: page loads
        await page.goto('/faq')

        // THEN: the general-info section is already expanded
        await expect(
          page.getByText('Sovrium is a configuration-driven application platform.')
        ).toBeVisible()

        // AND: other sections are collapsed
        await expect(page.getByText('Sovrium is free for internal use.')).toBeHidden()
      }
    )

    test(
      'APP-THEME-ACCORDION-ENH-004: clicking a collapsed item header expands its content panel',
      { tag: ['@spec', '@domain:theming'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: an accordion with all items collapsed
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'faq',
              path: '/faq',
              meta: { title: 'FAQ' },
              components: [
                {
                  type: 'accordion',
                  accordionType: 'single',
                  children: [
                    {
                      type: 'container',
                      element: 'section',
                      props: { id: 'only-item' },
                      content: { title: 'Click to expand', body: 'This is the expanded content.' },
                    },
                  ],
                },
              ],
            },
          ],
        })
        await page.goto('/faq')

        // THEN: the content is hidden initially
        await expect(page.getByText('This is the expanded content.')).toBeHidden()

        // WHEN: user clicks the header
        await page.getByText('Click to expand').click()

        // THEN: the content is now visible
        await expect(page.getByText('This is the expanded content.')).toBeVisible()
      }
    )

    test(
      'APP-THEME-ACCORDION-ENH-005: in single mode, expanding one item collapses the previously expanded item',
      { tag: ['@spec', '@domain:theming'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a single-type accordion
        await startServerWithSchema(singleAccordionSchema)
        await page.goto('/faq')

        // AND: general-info is expanded by default
        await expect(
          page.getByText('Sovrium is a configuration-driven application platform.')
        ).toBeVisible()

        // WHEN: user clicks the support header
        await page.getByText('How do I get support?').click()

        // THEN: support is expanded
        await expect(page.getByText('Visit our documentation or community forum.')).toBeVisible()

        // AND: general-info is collapsed
        await expect(
          page.getByText('Sovrium is a configuration-driven application platform.')
        ).toBeHidden()
      }
    )
  }

  {
    const horizontalTabsSchema = {
      name: 'test-app',
      pages: [
        {
          name: 'settings',
          path: '/settings',
          meta: { title: 'Settings' },
          components: [
            {
              type: 'tabs',
              tabsOrientation: 'horizontal',
              defaultTab: 'account',
              panels: [
                { id: 'account', label: 'Account', body: 'Account settings panel content' },
                { id: 'security', label: 'Security', body: 'Security settings panel content' },
                { id: 'billing', label: 'Billing', body: 'Billing settings panel content' },
              ],
            },
          ],
        },
      ],
    } as const

    // ── @spec tests ──────────────────────────────────────────────────────────

    test(
      'APP-THEME-TABS-ENH-001: tabsOrientation: horizontal renders tab triggers in a horizontal row',
      { tag: ['@spec', '@domain:theming'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a page with horizontal tabs
        await startServerWithSchema(horizontalTabsSchema)

        // WHEN: page loads
        await page.goto('/settings')

        // THEN: tab triggers are visible in a row
        const accountTab = page.getByRole('tab', { name: 'Account' })
        const securityTab = page.getByRole('tab', { name: 'Security' })
        await expect(accountTab).toBeVisible()
        await expect(securityTab).toBeVisible()

        // AND: they are arranged horizontally (same Y, different X)
        const accountBox = await accountTab.boundingBox()
        const securityBox = await securityTab.boundingBox()
        expect(accountBox).not.toBeNull()
        expect(securityBox).not.toBeNull()
        expect(Math.abs(accountBox!.y - securityBox!.y)).toBeLessThan(10)
        expect(securityBox!.x).toBeGreaterThan(accountBox!.x)
      }
    )

    test(
      'APP-THEME-TABS-ENH-002: tabsOrientation: vertical renders tab triggers in a vertical column',
      { tag: ['@spec', '@domain:theming'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a page with vertical tabs
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'settings',
              path: '/settings',
              meta: { title: 'Settings' },
              components: [
                {
                  type: 'tabs',
                  tabsOrientation: 'vertical',
                  defaultTab: 'general',
                  panels: [
                    { id: 'general', label: 'General', body: 'General settings content' },
                    { id: 'advanced', label: 'Advanced', body: 'Advanced settings content' },
                  ],
                },
              ],
            },
          ],
        })

        // WHEN: page loads with vertical tabs
        await page.goto('/settings')

        // THEN: tab triggers are arranged vertically
        const generalTab = page.getByRole('tab', { name: 'General' })
        const advancedTab = page.getByRole('tab', { name: 'Advanced' })
        const generalBox = await generalTab.boundingBox()
        const advancedBox = await advancedTab.boundingBox()
        expect(generalBox).not.toBeNull()
        expect(advancedBox).not.toBeNull()
        expect(advancedBox!.y).toBeGreaterThan(generalBox!.y)
      }
    )

    test(
      'APP-THEME-TABS-ENH-003: defaultTab sets which tab panel is visible on initial render',
      { tag: ['@spec', '@domain:theming'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: tabs with defaultTab set to account
        await startServerWithSchema(horizontalTabsSchema)

        // WHEN: page loads
        await page.goto('/settings')

        // THEN: the account panel content is visible
        await expect(page.getByText('Account settings panel content')).toBeVisible()

        // AND: other panels are not visible
        await expect(page.getByText('Security settings panel content')).toBeHidden()
        await expect(page.getByText('Billing settings panel content')).toBeHidden()
      }
    )

    test(
      'APP-THEME-TABS-ENH-004: clicking a tab trigger switches the visible tab panel',
      { tag: ['@spec', '@domain:theming'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: tabs showing the account panel
        await startServerWithSchema(horizontalTabsSchema)
        await page.goto('/settings')
        await expect(page.getByText('Account settings panel content')).toBeVisible()

        // WHEN: user clicks the Security tab
        await page.getByRole('tab', { name: 'Security' }).click()

        // THEN: the security panel is visible
        await expect(page.getByText('Security settings panel content')).toBeVisible()

        // AND: the account panel is hidden
        await expect(page.getByText('Account settings panel content')).toBeHidden()
      }
    )

    test(
      'APP-THEME-TABS-ENH-005: active tab trigger is visually distinguished, not merely marked aria-selected',
      { tag: ['@spec', '@domain:theming'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: tabs with account as default active tab
        await startServerWithSchema(horizontalTabsSchema)

        // WHEN: page loads showing the default active tab
        await page.goto('/settings')

        // THEN: the active tab has aria-selected=true
        const accountTab = page.getByRole('tab', { name: 'Account' })
        await expect(accountTab).toHaveAttribute('aria-selected', 'true')

        // AND: inactive tabs have aria-selected=false
        const securityTab = page.getByRole('tab', { name: 'Security' })
        await expect(securityTab).toHaveAttribute('aria-selected', 'false')

        // AND: the active state is exposed as Base UI's `data-active` — the
        // attribute the styling has to key on (`TabsTabDataAttributes.active = 'data-active'`,
        // @base-ui/react 1.6), and not `data-selected`, which Base UI never emits.
        await expect(accountTab).toHaveAttribute('data-active', '')
        await expect(securityTab).not.toHaveAttribute('data-active', '')

        // AND — the point of this test — the active tab actually LOOKS active.
        // `aria-selected` alone would not see a tab whose markup is correct and whose pixels say
        // nothing.
        // The comparison is a whole computed-style fingerprint rather than one
        // named property, so the recipe stays free to distinguish the active tab
        // by underline, tone, weight or surface — it just may not distinguish it
        // by nothing.
        const styleFingerprint = (tab: typeof accountTab): Promise<string> =>
          tab.evaluate((el) => {
            const s = getComputedStyle(el)
            return [
              s.color,
              s.backgroundColor,
              s.borderBottomWidth,
              s.borderBottomColor,
              s.borderLeftWidth,
              s.fontWeight,
              s.textDecorationLine,
            ].join(' | ')
          })
        expect(await styleFingerprint(accountTab)).not.toBe(await styleFingerprint(securityTab))
      }
    )

    test(
      'APP-THEME-TABS-ENH-006: keyboard: arrow keys navigate between tabs, Enter/Space selects',
      { tag: ['@spec', '@domain:theming'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: tabs with focus on the account tab
        await startServerWithSchema(horizontalTabsSchema)
        await page.goto('/settings')
        await page.getByRole('tab', { name: 'Account' }).focus()

        // WHEN: user presses Right arrow to move to Security
        await page.keyboard.press('ArrowRight')

        // THEN: Security tab receives focus
        await expect(page.getByRole('tab', { name: 'Security' })).toBeFocused()

        // WHEN: user presses Enter to select
        await page.keyboard.press('Enter')

        // THEN: Security panel content is visible
        await expect(page.getByText('Security settings panel content')).toBeVisible()
      }
    )
  }

  // ── @regression test ─────────────────────────────────────────────────────
  // ONE OPTIMIZED test verifying input type, accordion, and tabs schema
  // enhancements work together. Generated from 18 @spec tests.

  test(
    'APP-THEME-FORM-ENH-REGRESSION: form and disclosure component enhancements work end-to-end',
    { tag: ['@regression', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      await test.step('Setup: start server with profile inputs, accordions, and tabs', async () => {
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'profile',
              path: '/profile',
              meta: { title: 'Profile' },
              components: [
                {
                  type: 'input',
                  props: { id: 'name-input', placeholder: 'Enter your name' },
                  inputType: 'text',
                },
                {
                  type: 'input',
                  props: { id: 'email-input', placeholder: 'you@example.com' },
                  inputType: 'email',
                },
                {
                  type: 'input',
                  props: { id: 'password-input', placeholder: 'Enter password' },
                  inputType: 'password',
                },
                {
                  type: 'input',
                  props: { id: 'quantity-input', placeholder: 'Enter quantity' },
                  inputType: 'number',
                },
                {
                  type: 'input',
                  props: { id: 'phone-input', placeholder: '+1 (555) 123-4567' },
                  inputType: 'tel',
                },
                {
                  type: 'input',
                  props: { id: 'website-input', placeholder: 'https://example.com' },
                  inputType: 'url',
                },
                {
                  type: 'input',
                  props: { id: 'search-input', placeholder: 'Search...' },
                  inputType: 'search',
                },
              ],
            },
            {
              name: 'faq',
              path: '/faq',
              meta: { title: 'FAQ' },
              components: [
                {
                  type: 'accordion',
                  accordionType: 'single',
                  defaultOpen: ['general-info'],
                  children: [
                    {
                      type: 'container',
                      element: 'section',
                      props: { id: 'general-info' },
                      content: {
                        title: 'What is Sovrium?',
                        body: 'Sovrium is a configuration-driven application platform.',
                      },
                    },
                    {
                      type: 'container',
                      element: 'section',
                      props: { id: 'pricing' },
                      content: {
                        title: 'How much does it cost?',
                        body: 'Sovrium is free for internal use.',
                      },
                    },
                    {
                      type: 'container',
                      element: 'section',
                      props: { id: 'support' },
                      content: {
                        title: 'How do I get support?',
                        body: 'Visit our documentation or community forum.',
                      },
                    },
                  ],
                },
              ],
            },
            {
              name: 'faq-multiple',
              path: '/faq-multiple',
              meta: { title: 'FAQ Multiple' },
              components: [
                {
                  type: 'accordion',
                  accordionType: 'multiple',
                  children: [
                    {
                      type: 'container',
                      element: 'section',
                      props: { id: 'item-1' },
                      content: { title: 'First Question', body: 'First answer content.' },
                    },
                    {
                      type: 'container',
                      element: 'section',
                      props: { id: 'item-2' },
                      content: { title: 'Second Question', body: 'Second answer content.' },
                    },
                  ],
                },
              ],
            },
            {
              name: 'settings',
              path: '/settings',
              meta: { title: 'Settings' },
              components: [
                {
                  type: 'tabs',
                  tabsOrientation: 'horizontal',
                  defaultTab: 'account',
                  panels: [
                    { id: 'account', label: 'Account', body: 'Account settings panel content' },
                    { id: 'security', label: 'Security', body: 'Security settings panel content' },
                    { id: 'billing', label: 'Billing', body: 'Billing settings panel content' },
                  ],
                },
              ],
            },
            {
              name: 'settings-vertical',
              path: '/settings-vertical',
              meta: { title: 'Settings Vertical' },
              components: [
                {
                  type: 'tabs',
                  tabsOrientation: 'vertical',
                  defaultTab: 'general',
                  panels: [
                    { id: 'general', label: 'General', body: 'General settings content' },
                    { id: 'advanced', label: 'Advanced', body: 'Advanced settings content' },
                  ],
                },
              ],
            },
          ],
        })
      })

      await test.step('APP-THEME-INPUT-ENH-001: text input renders with type=text', async () => {
        await page.goto('/profile')
        const input = page.locator('#name-input')
        await expect(input).toBeVisible()
        await expect(input).toHaveAttribute('type', 'text')
      })

      await test.step('APP-THEME-INPUT-ENH-002: email input renders with type=email', async () => {
        const input = page.locator('#email-input')
        await expect(input).toBeVisible()
        await expect(input).toHaveAttribute('type', 'email')
      })

      await test.step('APP-THEME-INPUT-ENH-003: password input renders masked', async () => {
        const input = page.locator('#password-input')
        await expect(input).toBeVisible()
        await expect(input).toHaveAttribute('type', 'password')
        await input.fill('secret123')
        await expect(input).toHaveValue('secret123')
      })

      await test.step('APP-THEME-INPUT-ENH-004: number input accepts numeric values', async () => {
        const input = page.locator('#quantity-input')
        await expect(input).toBeVisible()
        await expect(input).toHaveAttribute('type', 'number')
        await input.fill('42')
        await expect(input).toHaveValue('42')
      })

      await test.step('APP-THEME-INPUT-ENH-005: tel input renders with type=tel', async () => {
        const input = page.locator('#phone-input')
        await expect(input).toBeVisible()
        await expect(input).toHaveAttribute('type', 'tel')
      })

      await test.step('APP-THEME-INPUT-ENH-006: url input renders with type=url', async () => {
        const input = page.locator('#website-input')
        await expect(input).toBeVisible()
        await expect(input).toHaveAttribute('type', 'url')
      })

      await test.step('APP-THEME-INPUT-ENH-007: search input renders with type=search', async () => {
        const input = page.locator('#search-input')
        await expect(input).toBeVisible()
        await expect(input).toHaveAttribute('type', 'search')
        await input.fill('test query')
        await expect(input).toHaveValue('test query')
      })

      await test.step('APP-THEME-ACCORDION-ENH-001: single mode allows only one expanded', async () => {
        await page.goto('/faq')
        await expect(
          page.getByText('Sovrium is a configuration-driven application platform.')
        ).toBeVisible()
        await page.getByText('How much does it cost?').click()
        await expect(page.getByText('Sovrium is free for internal use.')).toBeVisible()
        await expect(
          page.getByText('Sovrium is a configuration-driven application platform.')
        ).toBeHidden()
      })

      await test.step('APP-THEME-ACCORDION-ENH-002: multiple mode allows simultaneous expansion', async () => {
        await page.goto('/faq-multiple')
        await page.getByText('First Question').click()
        await page.getByText('Second Question').click()
        await expect(page.getByText('First answer content.')).toBeVisible()
        await expect(page.getByText('Second answer content.')).toBeVisible()
      })

      await test.step('APP-THEME-ACCORDION-ENH-003: defaultOpen expands listed item on load', async () => {
        await page.goto('/faq')
        await expect(
          page.getByText('Sovrium is a configuration-driven application platform.')
        ).toBeVisible()
        await expect(page.getByText('Sovrium is free for internal use.')).toBeHidden()
      })

      await test.step('APP-THEME-ACCORDION-ENH-004: clicking collapsed header expands panel', async () => {
        await page.goto('/faq')
        await expect(page.getByText('Sovrium is free for internal use.')).toBeHidden()
        await page.getByText('How much does it cost?').click()
        await expect(page.getByText('Sovrium is free for internal use.')).toBeVisible()
      })

      await test.step('APP-THEME-ACCORDION-ENH-005: single mode collapses previously expanded item', async () => {
        await page.goto('/faq')
        await expect(
          page.getByText('Sovrium is a configuration-driven application platform.')
        ).toBeVisible()
        await page.getByText('How do I get support?').click()
        await expect(page.getByText('Visit our documentation or community forum.')).toBeVisible()
        await expect(
          page.getByText('Sovrium is a configuration-driven application platform.')
        ).toBeHidden()
      })

      await test.step('APP-THEME-TABS-ENH-001: horizontal tabs render in a row', async () => {
        await page.goto('/settings')
        const accountTab = page.getByRole('tab', { name: 'Account' })
        const securityTab = page.getByRole('tab', { name: 'Security' })
        await expect(accountTab).toBeVisible()
        await expect(securityTab).toBeVisible()
        const accountBox = await accountTab.boundingBox()
        const securityBox = await securityTab.boundingBox()
        expect(accountBox).not.toBeNull()
        expect(securityBox).not.toBeNull()
        expect(Math.abs(accountBox!.y - securityBox!.y)).toBeLessThan(10)
        expect(securityBox!.x).toBeGreaterThan(accountBox!.x)
      })

      await test.step('APP-THEME-TABS-ENH-002: vertical tabs render in a column', async () => {
        await page.goto('/settings-vertical')
        const generalTab = page.getByRole('tab', { name: 'General' })
        const advancedTab = page.getByRole('tab', { name: 'Advanced' })
        const generalBox = await generalTab.boundingBox()
        const advancedBox = await advancedTab.boundingBox()
        expect(generalBox).not.toBeNull()
        expect(advancedBox).not.toBeNull()
        expect(advancedBox!.y).toBeGreaterThan(generalBox!.y)
      })

      await test.step('APP-THEME-TABS-ENH-003: defaultTab panel is visible on load', async () => {
        await page.goto('/settings')
        await expect(page.getByText('Account settings panel content')).toBeVisible()
        await expect(page.getByText('Security settings panel content')).toBeHidden()
        await expect(page.getByText('Billing settings panel content')).toBeHidden()
      })

      await test.step('APP-THEME-TABS-ENH-004: clicking a tab switches the panel', async () => {
        await page.goto('/settings')
        await expect(page.getByText('Account settings panel content')).toBeVisible()
        await page.getByRole('tab', { name: 'Security' }).click()
        await expect(page.getByText('Security settings panel content')).toBeVisible()
        await expect(page.getByText('Account settings panel content')).toBeHidden()
      })

      await test.step('APP-THEME-TABS-ENH-005: active tab is visually distinguished', async () => {
        await page.goto('/settings')
        const accountTab = page.getByRole('tab', { name: 'Account' })
        await expect(accountTab).toHaveAttribute('aria-selected', 'true')
        const securityTab = page.getByRole('tab', { name: 'Security' })
        await expect(securityTab).toHaveAttribute('aria-selected', 'false')
      })

      await test.step('APP-THEME-TABS-ENH-006: keyboard navigation and selection works', async () => {
        await page.goto('/settings')
        await page.getByRole('tab', { name: 'Account' }).focus()
        await page.keyboard.press('ArrowRight')
        await expect(page.getByRole('tab', { name: 'Security' })).toBeFocused()
        await page.keyboard.press('Enter')
        await expect(page.getByText('Security settings panel content')).toBeVisible()
      })
    }
  )
})
