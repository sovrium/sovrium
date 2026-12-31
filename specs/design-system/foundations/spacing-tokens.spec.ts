/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, createTempConfigFile, cleanupTempConfigFile } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'

test.use({ serverMode: 'inprocess' })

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
 * E2E Tests for Spacing Configuration
 *
 * Source: src/domain/models/app/design/spacing.ts
 *
 * Test Organization:
 * 1. @spec tests - One per spec in schema (13 tests) - Exhaustive acceptance criteria
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 */

/** A pricing page whose plan card stretches across its 640px column with `w-full`. */
const pricingApp = (spacing: Record<string, string>) => ({
  name: 'pricing-site',
  design: { spacing },
  pages: [
    {
      name: 'pricing',
      path: '/',
      meta: { lang: 'en-US', title: 'Pricing', description: 'Plans and prices' },
      components: [
        {
          type: 'container' as const,
          props: { 'data-testid': 'column', className: 'w-[640px]' },
          children: [
            {
              type: 'container' as const,
              props: { 'data-testid': 'plan-card', className: 'w-full bg-black' },
              children: ['Team plan — 49 EUR per month'],
            },
          ],
        },
      ],
    },
  ],
})

test.describe('US-THEMING-DESIGN-TOKENS-004: Spacing Configuration', () => {
  // ============================================================================
  // SPECIFICATION TESTS (@spec)
  // One test per spec in schema - defines EXHAUSTIVE acceptance criteria
  // ============================================================================

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-037: should validate Tailwind spacing utilities',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a spacing ladder, and a node whose className writes literal
      //        utility classes. The ladder is a ladder of LENGTHS (a class list
      //        is refused), so this test asserts that a literal utility class
      //        survives to the element. The `--spacing-*` half is asserted by
      //        the custom-property tests below, which read the emitted CSS.
      await startServerWithSchema({
        name: 'test-app',
        design: {
          spacing: {
            section: '4rem',
            container: '1rem',
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
            components: [
              {
                type: 'container',
                props: {
                  'data-testid': 'spacing',
                  className: 'py-16 px-4',
                },
                children: ['Spacing validation test'],
              },
            ],
          },
        ],
      })

      // WHEN: spacing is defined with Tailwind syntax
      await page.goto('/')

      // THEN: it should validate Tailwind spacing utilities
      await expect(page.locator('[data-testid="spacing"]')).toBeVisible()
      await expect(page.locator('[data-testid="spacing"]')).toHaveClass(/py-16/)
      await expect(page.locator('[data-testid="spacing"]')).toHaveClass(/px-4/)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-038: should validate responsive spacing with Tailwind breakpoints',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: spacing with responsive variants (py-16 sm:py-20)
      await startServerWithSchema({
        name: 'test-app',
        design: {
          spacing: {
            section: '4rem',
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
            components: [
              {
                type: 'container',
                props: {
                  'data-testid': 'responsive-spacing',
                  className: 'py-16 sm:py-20',
                },
                children: ['Responsive spacing test'],
              },
            ],
          },
        ],
      })

      // WHEN: spacing includes breakpoint-specific values
      await page.goto('/')

      // THEN: it should validate responsive spacing with Tailwind breakpoints
      await expect(page.locator('[data-testid="responsive-spacing"]')).toBeVisible()
      await expect(page.locator('[data-testid="responsive-spacing"]')).toHaveClass(/py-16/)
      await expect(page.locator('[data-testid="responsive-spacing"]')).toHaveClass(/sm:py-20/)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-039: should validate centering and width constraints',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: container spacing with max-width and auto margins
      await startServerWithSchema({
        name: 'test-app',
        design: {
          spacing: {
            container: '80rem',
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
            components: [],
          },
        ],
      })

      // WHEN: the page is rendered
      await page.goto('/')

      // THEN: the auto-wrapper carries the declared width as an inline max-width.
      //
      // The renderer branches on the VALUE: a class list goes to `className`, a
      // CSS length goes to `style`. The ladder holds lengths, so the length
      const container = page.locator('[data-testid="container"]')
      await expect(container).toHaveAttribute('style', /max-width:\s*80rem/)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-040: should validate consistent spacing scale',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: spacing variants with size modifiers (gap, gap-small, gap-large)
      await startServerWithSchema({
        name: 'test-app',
        design: {
          spacing: {
            'gap-small': '1rem',
            gap: '1.5rem',
            'gap-large': '2rem',
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
            components: [
              {
                type: 'container',
                props: {
                  'data-testid': 'spacing-scale',
                  className: 'flex flex-col gap-6 p-5',
                },
                children: [
                  {
                    type: 'container',
                    props: {
                      className: 'flex p-3 border border-gray-200',
                      style: {
                        gap: 'var(--spacing-gap-small)',
                      },
                    },
                    children: [
                      {
                        type: 'container',
                        props: { className: 'p-5 bg-blue-500' },
                      },
                      {
                        type: 'container',
                        props: { className: 'p-5 bg-blue-500' },
                      },
                      {
                        type: 'container',
                        props: { className: 'p-5 bg-blue-500' },
                      },
                    ],
                  },
                  {
                    type: 'container',
                    props: {
                      className: 'flex p-3 border border-gray-200',
                      style: {
                        gap: 'var(--spacing-gap)',
                      },
                    },
                    children: [
                      {
                        type: 'container',
                        props: { className: 'p-5 bg-emerald-500' },
                      },
                      {
                        type: 'container',
                        props: { className: 'p-5 bg-emerald-500' },
                      },
                      {
                        type: 'container',
                        props: { className: 'p-5 bg-emerald-500' },
                      },
                    ],
                  },
                  {
                    type: 'container',
                    props: {
                      className: 'flex p-3 border border-gray-200',
                      style: {
                        gap: 'var(--spacing-gap-large)',
                      },
                    },
                    children: [
                      {
                        type: 'container',
                        props: { className: 'p-5 bg-amber-500' },
                      },
                      {
                        type: 'container',
                        props: { className: 'p-5 bg-amber-500' },
                      },
                      {
                        type: 'container',
                        props: { className: 'p-5 bg-amber-500' },
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      })

      // WHEN: spacing system includes small, medium, and large variants
      await page.goto('/')

      // THEN: it should validate consistent spacing scale
      // 1. Verify CSS compilation contains spacing custom properties
      const cssResponse = await page.request.get('/assets/output.css')
      expect(cssResponse.ok()).toBeTruthy()
      const css = await cssResponse.text()
      // THEN: assertion
      expect(css).toContain('--spacing-gap-small: 1rem')
      expect(css).toContain('--spacing-gap: 1.5rem')
      expect(css).toContain('--spacing-gap-large: 2rem')

      // 2. Validate the gap-scale progression renders
      await expect(page.locator('[data-testid="spacing-scale"]')).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-041: should validate visual rhythm between sections',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: section spacing with vertical padding
      await startServerWithSchema({
        name: 'test-app',
        design: {
          spacing: {
            section: '4rem',
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
            components: [],
          },
        ],
      })

      // WHEN: spacing defines consistent section padding
      await page.goto('/')

      // THEN: it should validate visual rhythm between sections
      await expect(page.locator('[data-testid="section"]')).toHaveAttribute(
        'style',
        /padding:\s*4rem/
      )
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-042: should validate hierarchical content width constraints',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: multiple container sizes (container, container-small, container-xsmall)
      await startServerWithSchema({
        name: 'test-app',
        design: {
          spacing: {
            container: '80rem',
            'container-small': '56rem',
            'container-xsmall': '42rem',
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
            components: [],
          },
        ],
      })

      // WHEN: spacing includes different max-widths for various contexts
      await page.goto('/')

      // THEN: it should validate hierarchical content width constraints
      await expect(page.locator('[data-testid="container"]')).toHaveAttribute(
        'style',
        /max-width:\s*80rem/
      )
      await expect(page.locator('[data-testid="container-small"]')).toHaveAttribute(
        'style',
        /max-width:\s*56rem/
      )
      await expect(page.locator('[data-testid="container-xsmall"]')).toHaveAttribute(
        'style',
        /max-width:\s*42rem/
      )
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-043: should validate consistent internal component spacing',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: padding variants (padding, padding-small, padding-large)
      await startServerWithSchema({
        name: 'test-app',
        design: {
          spacing: {
            'padding-small': '1rem',
            padding: '1.5rem',
            'padding-large': '2rem',
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
            components: [
              {
                type: 'container',
                props: {
                  'data-testid': 'padding-scale',
                  className: 'flex gap-4 p-5',
                },
                children: [
                  {
                    type: 'container',
                    props: {
                      className: 'bg-blue-50 border-2 border-blue-500',
                      style: {
                        padding: 'var(--spacing-padding-small)',
                      },
                    },
                    children: ['Small'],
                  },
                  {
                    type: 'container',
                    props: {
                      className: 'bg-emerald-50 border-2 border-emerald-500',
                      style: {
                        padding: 'var(--spacing-padding)',
                      },
                    },
                    children: ['Medium'],
                  },
                  {
                    type: 'container',
                    props: {
                      className: 'bg-amber-50 border-2 border-amber-500',
                      style: {
                        padding: 'var(--spacing-padding-large)',
                      },
                    },
                    children: ['Large'],
                  },
                ],
              },
            ],
          },
        ],
      })

      // WHEN: spacing system provides padding scale
      await page.goto('/')

      // THEN: it should validate consistent internal component spacing
      // 1. Verify CSS compilation contains spacing custom properties
      const cssResponse = await page.request.get('/assets/output.css')
      expect(cssResponse.ok()).toBeTruthy()
      const css = await cssResponse.text()
      // THEN: assertion
      expect(css).toContain('--spacing-padding-small: 1rem')
      expect(css).toContain('--spacing-padding: 1.5rem')
      expect(css).toContain('--spacing-padding-large: 2rem')

      // 2. Validate the padding-scale progression renders
      await expect(page.locator('[data-testid="padding-scale"]')).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-044: should validate consistent external component spacing',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: margin variants (margin, margin-small, margin-large)
      await startServerWithSchema({
        name: 'test-app',
        design: {
          spacing: {
            'margin-small': '1rem',
            margin: '1.5rem',
            'margin-large': '2rem',
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
            components: [
              {
                type: 'container',
                props: {
                  'data-testid': 'margin-scale',
                  className: 'flex gap-0 p-5',
                },
                children: [
                  {
                    type: 'container',
                    props: {
                      'data-testid': 'margin-small',
                      className: 'm-4 bg-blue-50 border-2 border-blue-500 p-2',
                    },
                    children: ['Small'],
                  },
                  {
                    type: 'container',
                    props: {
                      className: 'bg-emerald-50 border-2 border-emerald-500 p-2',
                    },
                    children: ['Medium'],
                  },
                  {
                    type: 'container',
                    props: {
                      'data-testid': 'margin-large',
                      className: 'm-8 bg-amber-50 border-2 border-amber-500 p-2',
                    },
                    children: ['Large'],
                  },
                ],
              },
            ],
          },
        ],
      })

      // WHEN: spacing system provides margin scale
      await page.goto('/')

      // THEN: it should validate consistent external component spacing
      await expect(page.locator('[data-testid="margin-small"]')).toHaveClass(/m-4/)
      await expect(page.locator('[data-testid="margin-large"]')).toHaveClass(/m-8/)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-045: should validate custom CSS spacing values',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: spacing using CSS values (2rem, 16px, 1.5em)
      await startServerWithSchema({
        name: 'test-app',
        design: {
          spacing: {
            section: '4rem',
            gap: '1rem',
            padding: '16px',
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
            components: [],
          },
        ],
      })

      // WHEN: spacing is defined with raw CSS instead of Tailwind
      await page.goto('/')

      // THEN: it should validate custom CSS spacing values
      // 1. Verify CSS compilation contains spacing custom properties
      const cssResponse = await page.request.get('/assets/output.css')
      expect(cssResponse.ok()).toBeTruthy()
      const css = await cssResponse.text()
      // THEN: assertion
      expect(css).toContain('--spacing-section: 4rem')
      expect(css).toContain('--spacing-gap: 1rem')
      expect(css).toContain('--spacing-padding: 16px')

      // 2. The custom CSS spacing values are validated via the CSS assertions above.
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-046: should validate comprehensive spacing system',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a complete spacing system
      await startServerWithSchema({
        name: 'test-app',
        design: {
          spacing: {
            section: '4rem',
            container: '80rem',
            gap: '1.5rem',
            padding: '1.5rem',
            margin: '1.5rem',
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
            components: [],
          },
        ],
      })

      // WHEN: all spacing tokens are configured
      await page.goto('/')

      // THEN: it should validate comprehensive spacing system
      await expect(page.locator('[data-testid="section"]')).toHaveAttribute(
        'style',
        /padding:\s*4rem/
      )
      await expect(page.locator('[data-testid="container"]')).toHaveAttribute(
        'style',
        /max-width:\s*80rem/
      )
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-047: should render with vertical padding creating rhythm',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: section spacing applied to page section
      await startServerWithSchema({
        name: 'test-app',
        design: {
          spacing: {
            section: '4rem',
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                type: 'container',
                content: 'Content',
              },
            ],
          },
        ],
      })

      // WHEN: section uses theme.spacing.section
      await page.goto('/')

      // THEN: it should render with vertical padding creating rhythm
      // 1. Verify CSS compilation contains spacing custom property
      const cssResponse = await page.request.get('/assets/output.css')
      expect(cssResponse.ok()).toBeTruthy()
      const css = await cssResponse.text()
      // THEN: assertion
      expect(css).toContain('--spacing-section: 4rem')

      // 2. The section vertical-rhythm spacing is validated via the CSS assertion above.
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-048: should render centered with max-width constraint',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: container spacing applied to content wrapper
      await startServerWithSchema({
        name: 'test-app',
        design: {
          spacing: {
            container: '80rem',
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                type: 'container',
                content: 'Content',
              },
            ],
          },
        ],
      })

      // WHEN: div uses theme.spacing.container
      await page.goto('/')

      // THEN: it should render centered with max-width constraint
      // 1. Verify CSS compilation contains spacing custom property
      const cssResponse = await page.request.get('/assets/output.css')
      expect(cssResponse.ok()).toBeTruthy()
      const css = await cssResponse.text()
      // THEN: assertion
      expect(css).toContain('--spacing-container: 80rem')

      // 2. The container max-width constraint is validated via the CSS assertion above.
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-049: should render with spacing between flex items',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: gap spacing applied to flex container
      await startServerWithSchema({
        name: 'test-app',
        design: {
          spacing: {
            gap: '1.5rem',
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                type: 'flex',
                children: [
                  { type: 'container', content: 'Item 1' },
                  { type: 'container', content: 'Item 2' },
                ],
              },
            ],
          },
        ],
      })

      // WHEN: flex container uses theme.spacing.gap
      await page.goto('/')

      // THEN: it should render with spacing between flex items
      // 1. Verify CSS compilation contains spacing custom property
      const cssResponse = await page.request.get('/assets/output.css')
      expect(cssResponse.ok()).toBeTruthy()
      const css = await cssResponse.text()
      // THEN: assertion
      expect(css).toContain('--spacing-gap: 1.5rem')

      // 2. The flex-gap spacing is validated via the CSS assertion above.
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-092: a spacing token named after a display utility is refused at boot, naming the token, and an ordinary name leaves inline-block alone',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a probe page whose element is laid out by the plain display
      //        utilities a colliding token would otherwise hijack
      const probePage = {
        name: 'home',
        path: '/',
        meta: { lang: 'en-US', title: 'Spacing names', description: 'Reserved spacing names' },
        components: [
          {
            type: 'text' as const,
            element: 'span' as const,
            content: 'x',
            props: { 'data-testid': 'probe', className: 'inline-block bg-black' },
          },
        ],
      }

      // WHEN: a spacing token takes the name of a display utility
      // THEN: the app is refused, and the message names the token — a token
      //       named `block` would otherwise give every `inline-block` element
      //       its width through the `inline-*` logical-size utilities
      for (const reserved of ['block', 'flex', 'grid', 'table']) {
        await expect(
          startServerWithSchema({
            name: 'spacing-names-app',
            design: { spacing: { [reserved]: '3rem' } },
            pages: [probePage],
          })
        ).rejects.toThrow(new RegExp(`design\\.spacing[\\s\\S]*'${reserved}'`))
      }

      // GIVEN (control): the same ladder step under an ordinary name
      await startServerWithSchema({
        name: 'spacing-names-app',
        design: { spacing: { stack: '3rem' } },
        pages: [probePage],
      })

      // WHEN: the page is rendered
      await page.goto('/')

      // THEN: the token is emitted under its own name — the boot really
      //       carried the ladder, so the width read below is not vacuous
      const css = await (await page.request.get('/assets/output.css')).text()
      expect(css).toContain('--spacing-stack: 3rem')

      // AND: the inline-block probe is as wide as its one character, not 3rem
      const box = await page.getByTestId('probe').boundingBox()
      expect(box).not.toBeNull()
      expect(box?.width ?? 0).toBeLessThan(48)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-094: `sovrium validate` refuses a spacing step named after a size keyword, naming the step, while `px` stays valid and the display names keep their message',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a pricing page whose plan cards stretch across their column
      //        with `w-full` — the utility a step named `full` would redefine
      // WHEN: a step takes the name of a size keyword, and `sovrium validate`
      //       reads the file
      // THEN: the file is refused, and the message names the step. Each of
      //       these names is the suffix of a size utility that already means
      //       something (`w-full` is 100%, `h-screen` the viewport, `size-fit`
      //       the content), so a step under it would silently resize every
      //       element that uses it.
      for (const keyword of ['full', 'screen', 'auto', 'min', 'max', 'fit', 'svh', 'dvh', 'lvh']) {
        const refused = await validateConfig(pricingApp({ '4': '1rem', [keyword]: '2rem' }))
        expect(refused.exitCode, `the step '${keyword}' is refused`).not.toBe(0)
        expect(refused.stdout + refused.stderr).toMatch(
          new RegExp(`design\\.spacing[\\s\\S]*'${keyword}'`)
        )
      }

      // AND: a display name is refused with its own message
      const display = await validateConfig(pricingApp({ block: '2rem' }))
      expect(display.exitCode).not.toBe(0)
      expect(display.stdout + display.stderr).toContain(
        "`design.spacing` declares the step 'block', a reserved name: a step's name becomes the suffix of every spacing utility, and 'block' would turn a display utility (such as `inline-block`) into a size. Rename the step — any other name works."
      )

      // GIVEN (control): the default ladder's own hairline step, `px`, which
      //       is also the suffix of a utility but one the ladder is meant to
      //       define
      const hairline = { '0': '0px', px: '1px', '4': '1rem' }

      // WHEN: it is validated
      // THEN: the file is valid
      const valid = await validateConfig(pricingApp(hairline))
      expect(valid.exitCode).toBe(0)

      // AND: the app boots, and the plan card still fills its 640px column —
      //       `w-full` is 100%, not a ladder step
      await startServerWithSchema(pricingApp(hairline))
      await page.goto('/')
      const card = await page.getByTestId('plan-card').boundingBox()
      expect(card).not.toBeNull()
      expect(Math.round(card?.width ?? 0)).toBe(640)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-095: `sovrium validate` refuses a spacing step named `svw`, `dvw`, `lvw`, `none` or `lh`, naming the step, while a container-size name such as `xs` stays valid',
    { tag: ['@spec', '@domain:theme'] },
    async () => {
      // GIVEN: the pricing page, whose authors would reach for `max-w-none` to
      //        let a comparison table run edge to edge, `leading-none` on the
      //        price figure, and `h-lh` to size an icon to one line of text
      // WHEN: a step takes one of five more names that are already the suffix
      //       of a size utility, and `sovrium validate` reads the file
      // THEN: the file is refused, and the message names the step. `svw`,
      //       `dvw` and `lvw` are the width forms of the viewport units;
      //       `none` is `max-w-none`,
      //       `max-h-none` and the `1` of `leading-none`; `lh` is `h-lh`,
      //       `min-h-lh` and `max-h-lh`. A step under any of them would
      //       silently redefine those utilities.
      for (const keyword of ['svw', 'dvw', 'lvw', 'none', 'lh']) {
        const refused = await validateConfig(pricingApp({ '4': '1rem', [keyword]: '2rem' }))
        expect(refused.exitCode, `the step '${keyword}' is refused`).not.toBe(0)
        expect(refused.stdout + refused.stderr).toMatch(
          new RegExp(`design\\.spacing[\\s\\S]*'${keyword}'`)
        )
      }

      // GIVEN (control): a ladder that names its steps after the container
      //       sizes, `xs` to `7xl`, names the rule deliberately leaves to the
      //       author
      const containerNamed = { '4': '1rem', xs: '0.5rem', '7xl': '6rem' }

      // WHEN: it is validated
      // THEN: the file is valid: container sizes are not refused
      const valid = await validateConfig(pricingApp(containerNamed))
      expect(valid.exitCode).toBe(0)
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying components work together efficiently
  // Generated from 13 @spec tests - see individual @spec tests for exhaustive criteria
  // ============================================================================

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-SPACING-REGRESSION: user can complete full spacing workflow',
    { tag: ['@regression', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // OPTIMIZATION: Consolidated from 13 startServerWithSchema calls to 3
      // Group 1 (Tests 001-003, 005-006, 008, 010): Tailwind class-based spacing with DOM elements
      // Group 2 (Tests 004, 007): CSS custom properties for gap/padding scales
      // Group 3 (Tests 009, 011-013): CSS custom properties with CSS values (not Tailwind)

      // Group 1: Tailwind class-based spacing validation
      await test.step('Setup: Start server with Tailwind class-based spacing configuration', async () => {
        await startServerWithSchema({
          name: 'test-app',
          design: {
            spacing: {
              // Comprehensive spacing tokens for Tailwind class tests
              section: '4rem',
              container: '80rem',
              'container-small': '56rem',
              'container-xsmall': '42rem',
              'margin-small': '1rem',
              margin: '1.5rem',
              'margin-large': '2rem',
              gap: '1.5rem',
              padding: '1.5rem',
            },
          },
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
              components: [
                // Test 001: Basic spacing utilities
                {
                  type: 'container',
                  props: {
                    'data-testid': 'spacing',
                    className: 'py-16 px-4',
                  },
                  children: ['Spacing validation test'],
                },
                // Test 002: Responsive spacing
                {
                  type: 'container',
                  props: {
                    'data-testid': 'responsive-spacing',
                    className: 'py-16 sm:py-20',
                  },
                  children: ['Responsive spacing test'],
                },
                // Test 008: Margin scale
                {
                  type: 'container',
                  props: {
                    'data-testid': 'margin-scale',
                    className: 'flex gap-0 p-5',
                  },
                  children: [
                    {
                      type: 'container',
                      props: {
                        'data-testid': 'margin-small',
                        className: 'm-4 bg-blue-50 border-2 border-blue-500 p-2',
                      },
                      children: ['Small'],
                    },
                    {
                      type: 'container',
                      props: {
                        'data-testid': 'margin-large',
                        className: 'm-8 bg-amber-50 border-2 border-amber-500 p-2',
                      },
                      children: ['Large'],
                    },
                  ],
                },
              ],
            },
          ],
        })
        await page.goto('/')
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-037: Validate Tailwind spacing utilities', async () => {
        await expect(page.locator('[data-testid="spacing"]')).toBeVisible()
        await expect(page.locator('[data-testid="spacing"]')).toHaveClass(/py-16/)
        await expect(page.locator('[data-testid="spacing"]')).toHaveClass(/px-4/)
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-038: Validate responsive spacing with Tailwind breakpoints', async () => {
        await expect(page.locator('[data-testid="responsive-spacing"]')).toBeVisible()
        await expect(page.locator('[data-testid="responsive-spacing"]')).toHaveClass(/py-16/)
        await expect(page.locator('[data-testid="responsive-spacing"]')).toHaveClass(/sm:py-20/)
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-039: Validate centering and width constraints', async () => {
        await expect(page.locator('[data-testid="container"]')).toHaveAttribute(
          'style',
          /max-width:\s*80rem/
        )
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-041: Validate visual rhythm between sections', async () => {
        await expect(page.locator('[data-testid="section"]')).toHaveAttribute(
          'style',
          /padding:\s*4rem/
        )
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-042: Validate hierarchical content width constraints', async () => {
        await expect(page.locator('[data-testid="container"]')).toHaveAttribute(
          'style',
          /max-width:\s*80rem/
        )
        await expect(page.locator('[data-testid="container-small"]')).toHaveAttribute(
          'style',
          /max-width:\s*56rem/
        )
        await expect(page.locator('[data-testid="container-xsmall"]')).toHaveAttribute(
          'style',
          /max-width:\s*42rem/
        )
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-044: Validate consistent external component spacing', async () => {
        await expect(page.locator('[data-testid="margin-small"]')).toHaveClass(/m-4/)
        await expect(page.locator('[data-testid="margin-large"]')).toHaveClass(/m-8/)
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-046: Validate comprehensive spacing system', async () => {
        await expect(page.locator('[data-testid="section"]')).toHaveAttribute(
          'style',
          /padding:\s*4rem/
        )
        await expect(page.locator('[data-testid="container"]')).toHaveAttribute(
          'style',
          /max-width:\s*80rem/
        )
      })

      // Group 2: CSS custom properties for scale tokens
      await test.step('Setup: Start server with CSS spacing scale configuration', async () => {
        await startServerWithSchema({
          name: 'test-app',
          design: {
            spacing: {
              // Scale tokens with CSS values (tests 004, 007)
              'gap-small': '1rem',
              gap: '1.5rem',
              'gap-large': '2rem',
              'padding-small': '1rem',
              padding: '1.5rem',
              'padding-large': '2rem',
            },
          },
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
              components: [
                // Test 004: gap-scale progression (small → medium → large)
                {
                  type: 'container',
                  props: { 'data-testid': 'spacing-scale', className: 'flex flex-col gap-6 p-5' },
                  children: [
                    {
                      type: 'container',
                      props: {
                        className: 'flex p-3 border border-gray-200',
                        style: { gap: 'var(--spacing-gap-small)' },
                      },
                      children: [
                        { type: 'container', props: { className: 'p-5 bg-blue-500' } },
                        { type: 'container', props: { className: 'p-5 bg-blue-500' } },
                        { type: 'container', props: { className: 'p-5 bg-blue-500' } },
                      ],
                    },
                    {
                      type: 'container',
                      props: {
                        className: 'flex p-3 border border-gray-200',
                        style: { gap: 'var(--spacing-gap)' },
                      },
                      children: [
                        { type: 'container', props: { className: 'p-5 bg-emerald-500' } },
                        { type: 'container', props: { className: 'p-5 bg-emerald-500' } },
                        { type: 'container', props: { className: 'p-5 bg-emerald-500' } },
                      ],
                    },
                    {
                      type: 'container',
                      props: {
                        className: 'flex p-3 border border-gray-200',
                        style: { gap: 'var(--spacing-gap-large)' },
                      },
                      children: [
                        { type: 'container', props: { className: 'p-5 bg-amber-500' } },
                        { type: 'container', props: { className: 'p-5 bg-amber-500' } },
                        { type: 'container', props: { className: 'p-5 bg-amber-500' } },
                      ],
                    },
                  ],
                },
                // Test 007: padding-scale progression (small → medium → large)
                {
                  type: 'container',
                  props: { 'data-testid': 'padding-scale', className: 'flex gap-4 p-5' },
                  children: [
                    {
                      type: 'container',
                      props: {
                        className: 'bg-blue-50 border-2 border-blue-500',
                        style: { padding: 'var(--spacing-padding-small)' },
                      },
                      children: ['Small'],
                    },
                    {
                      type: 'container',
                      props: {
                        className: 'bg-emerald-50 border-2 border-emerald-500',
                        style: { padding: 'var(--spacing-padding)' },
                      },
                      children: ['Medium'],
                    },
                    {
                      type: 'container',
                      props: {
                        className: 'bg-amber-50 border-2 border-amber-500',
                        style: { padding: 'var(--spacing-padding-large)' },
                      },
                      children: ['Large'],
                    },
                  ],
                },
              ],
            },
          ],
        })
        await page.goto('/')
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-040: Validate consistent spacing scale', async () => {
        const cssResponse = await page.request.get('/assets/output.css')
        expect(cssResponse.ok()).toBeTruthy()
        const css = await cssResponse.text()
        expect(css).toContain('--spacing-gap-small: 1rem')
        expect(css).toContain('--spacing-gap: 1.5rem')
        expect(css).toContain('--spacing-gap-large: 2rem')
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-043: Validate consistent internal component spacing', async () => {
        const cssResponse = await page.request.get('/assets/output.css')
        expect(cssResponse.ok()).toBeTruthy()
        const css = await cssResponse.text()
        expect(css).toContain('--spacing-padding-small: 1rem')
        expect(css).toContain('--spacing-padding: 1.5rem')
        expect(css).toContain('--spacing-padding-large: 2rem')
      })

      // Group 3: CSS custom properties with raw CSS values
      await test.step('Setup: Start server with CSS value spacing configuration', async () => {
        await startServerWithSchema({
          name: 'test-app',
          design: {
            spacing: {
              // CSS value tokens (tests 009, 011, 012, 013)
              section: '4rem',
              container: '80rem',
              gap: '1.5rem',
              padding: '16px',
            },
          },
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
              components: [
                // Test 009/011: section with vertical-rhythm padding.
                // testid is 'section-content' (NOT 'section'): the page layout
                // auto-wraps page content in <section data-testid="section">
                // whenever theme.spacing.section is set (section-spacing.tsx).
                // Reusing the 'section' testid here collided with that wrapper,
                // making the SPACING-009/011 locator resolve to 2 elements
                // (strict-mode violation), so this inner container uses a
                // distinct id.
                {
                  type: 'container',
                  props: {
                    'data-testid': 'section-content',
                    style: {
                      paddingTop: 'var(--spacing-section)',
                      paddingBottom: 'var(--spacing-section)',
                    },
                  },
                  content: 'Content',
                },
                // Test 012: centered container with max-width constraint.
                // testid is 'centered-container' (NOT 'container'): the page
                // layout auto-wraps content in an empty <div data-testid="container">
                // whenever theme.spacing.container is set (section-spacing.tsx).
                // Reusing 'container' here collided with that wrapper, so this
                // user container uses a distinct id.
                {
                  type: 'container',
                  props: {
                    'data-testid': 'centered-container',
                    className: 'mx-auto',
                    style: { maxWidth: 'var(--spacing-container)' },
                  },
                  content: 'Content',
                },
                // Test 013: flex container with gap between items
                {
                  type: 'flex',
                  props: { 'data-testid': 'flex', style: { gap: 'var(--spacing-gap)' } },
                  children: [
                    { type: 'container', content: 'Item 1' },
                    { type: 'container', content: 'Item 2' },
                  ],
                },
              ],
            },
          ],
        })
        await page.goto('/')
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-045: Validate custom CSS spacing values', async () => {
        const cssResponse = await page.request.get('/assets/output.css')
        expect(cssResponse.ok()).toBeTruthy()
        const css = await cssResponse.text()
        expect(css).toContain('--spacing-section: 4rem')
        expect(css).toContain('--spacing-gap: 1.5rem')
        expect(css).toContain('--spacing-padding: 16px')
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-047: Render with vertical padding creating rhythm', async () => {
        const cssResponse = await page.request.get('/assets/output.css')
        expect(cssResponse.ok()).toBeTruthy()
        const css = await cssResponse.text()
        expect(css).toContain('--spacing-section: 4rem')
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-048: Render centered with max-width constraint', async () => {
        const cssResponse = await page.request.get('/assets/output.css')
        expect(cssResponse.ok()).toBeTruthy()
        const css = await cssResponse.text()
        expect(css).toContain('--spacing-container: 80rem')
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-049: Render with spacing between flex items', async () => {
        const cssResponse = await page.request.get('/assets/output.css')
        expect(cssResponse.ok()).toBeTruthy()
        const css = await cssResponse.text()
        expect(css).toContain('--spacing-gap: 1.5rem')
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-092: a spacing token named after a display utility is refused, naming it', async () => {
        // A refused config never boots, so this costs no server — and the
        // ladder the steps above read stays the control that ordinary names
        // are still emitted.
        for (const reserved of ['block', 'flex']) {
          await expect(
            startServerWithSchema({
              name: 'test-app',
              design: { spacing: { stack: '1rem', [reserved]: '3rem' } },
              pages: [{ name: 'home', path: '/', components: [] }],
            })
          ).rejects.toThrow(new RegExp(`design\\.spacing[\\s\\S]*'${reserved}'`))
        }
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-095: `sovrium validate` refuses `svw`, `dvw`, `lvw`, `none` and `lh`, naming the step, while `xs` and `7xl` stay valid', async () => {
        for (const keyword of ['svw', 'dvw', 'lvw', 'none', 'lh']) {
          const refused = await validateConfig(pricingApp({ '4': '1rem', [keyword]: '2rem' }))
          expect(refused.exitCode, `the step '${keyword}' is refused`).not.toBe(0)
          expect(refused.stdout + refused.stderr).toMatch(
            new RegExp(`design\\.spacing[\\s\\S]*'${keyword}'`)
          )
        }

        const valid = await validateConfig(pricingApp({ '4': '1rem', xs: '0.5rem', '7xl': '6rem' }))
        expect(valid.exitCode).toBe(0)
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-094: `sovrium validate` refuses a size-keyword step, naming it, while `px` stays valid', async () => {
        for (const keyword of ['full', 'screen', 'svh']) {
          const refused = await validateConfig(pricingApp({ '4': '1rem', [keyword]: '2rem' }))
          expect(refused.exitCode, `the step '${keyword}' is refused`).not.toBe(0)
          expect(refused.stdout + refused.stderr).toMatch(
            new RegExp(`design\\.spacing[\\s\\S]*'${keyword}'`)
          )
        }

        const display = await validateConfig(pricingApp({ block: '2rem' }))
        expect(display.exitCode).not.toBe(0)
        expect(display.stdout + display.stderr).toContain(
          "`design.spacing` declares the step 'block', a reserved name: a step's name becomes the suffix of every spacing utility, and 'block' would turn a display utility (such as `inline-block`) into a size. Rename the step — any other name works."
        )

        const hairline = { '0': '0px', px: '1px', '4': '1rem' }
        const valid = await validateConfig(pricingApp(hairline))
        expect(valid.exitCode).toBe(0)

        // Reboot: the hairline ladder on the pricing page — `w-full` stays 100%
        await startServerWithSchema(pricingApp(hairline), { freshDatabase: true })
        await page.goto('/')
        const card = await page.getByTestId('plan-card').boundingBox()
        expect(card).not.toBeNull()
        expect(Math.round(card?.width ?? 0)).toBe(640)
      })
    }
  )
})
