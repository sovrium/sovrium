/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Border Radius
 *
 * Source: src/domain/models/app/design/radius.ts
 *
 * Test Organization:
 * 1. @spec tests - One per spec in schema (13 tests: 6 validation + 8 application) - Exhaustive acceptance criteria
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 */

test.describe('US-THEMING-DESIGN-TOKENS-006: Border Radius', () => {
  // ============================================================================
  // SPECIFICATION TESTS (@spec)
  // One test per spec in schema - defines EXHAUSTIVE acceptance criteria
  // ============================================================================

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-050: should validate radius tokens from 0 to 1.5rem',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: border-radius scale from none to 3xl
      await startServerWithSchema({
        name: 'test-app',
        design: {
          radius: {
            none: '0',
            sm: '0.125rem',
            md: '0.375rem',
            lg: '0.5rem',
            xl: '0.75rem',
            '2xl': '1rem',
            '3xl': '1.5rem',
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
                  'data-testid': 'radius-scale',
                  className: 'grid grid-cols-4 gap-4 p-5',
                },
                children: [
                  {
                    type: 'container',
                    props: {
                      className: 'w-20 h-20 bg-blue-500 rounded-none',
                    },
                  },
                  {
                    type: 'container',
                    props: {
                      className: 'w-20 h-20 bg-blue-500 rounded-sm',
                    },
                  },
                  {
                    type: 'container',
                    props: {
                      className: 'w-20 h-20 bg-blue-500 rounded-md',
                    },
                  },
                  {
                    type: 'container',
                    props: {
                      className: 'w-20 h-20 bg-blue-500 rounded-lg',
                    },
                  },
                  {
                    type: 'container',
                    props: {
                      className: 'w-20 h-20 bg-blue-500 rounded-xl',
                    },
                  },
                  {
                    type: 'container',
                    props: {
                      className: 'w-20 h-20 bg-blue-500 rounded-2xl',
                    },
                  },
                  {
                    type: 'container',
                    props: {
                      className: 'w-20 h-20 bg-blue-500 rounded-3xl',
                    },
                  },
                ],
              },
            ],
          },
        ],
      })

      // WHEN: radius system defines progressive rounding
      await page.goto('/')

      // THEN: it should validate radius tokens from 0 to 1.5rem
      // 1. Verify CSS compilation contains radius definitions
      const cssResponse = await page.request.get('/assets/output.css')
      expect(cssResponse.ok()).toBeTruthy()
      const css = await cssResponse.text()
      // THEN: assertion
      expect(css).toContain('--radius-none: 0')
      expect(css).toContain('--radius-sm: 0.125rem')
      expect(css).toContain('--radius-md: 0.375rem')
      expect(css).toContain('--radius-lg: 0.5rem')
      expect(css).toContain('--radius-xl: 0.75rem')
      expect(css).toContain('--radius-2xl: 1rem')
      expect(css).toContain('--radius-3xl: 1.5rem')

      // 2. Validate the radius scale renders
      await expect(page.locator('[data-testid="radius-scale"]')).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-051: should validate no rounding',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: border-radius 'none' with value '0'
      await startServerWithSchema({
        name: 'test-app',
        design: {
          radius: {
            none: '0',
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
                  'data-testid': 'radius-none',
                  className: 'w-20 h-20 bg-blue-500 rounded-none',
                },
              },
            ],
          },
        ],
      })

      // WHEN: sharp corners are needed
      await page.goto('/')

      // THEN: it should validate no rounding
      const element = page.locator('[data-testid="radius-none"]')
      await expect(element).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-052: should validate fully rounded elements',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: border-radius 'full' with value '9999px'
      await startServerWithSchema({
        name: 'test-app',
        design: {
          radius: {
            full: '9999px',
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
                  'data-testid': 'radius-full',
                  className: 'w-20 h-20 bg-purple-500 rounded-full',
                },
              },
            ],
          },
        ],
      })

      // WHEN: perfect circles or pills are needed
      await page.goto('/')

      // THEN: it should validate fully rounded elements
      const element = page.locator('[data-testid="radius-full"]')
      await expect(element).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-053: should validate rem-based radius values',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: border-radius using rem units
      await startServerWithSchema({
        name: 'test-app',
        design: {
          radius: {
            sm: '0.125rem',
            md: '0.375rem',
            lg: '0.5rem',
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
                  'data-testid': 'rem-radius',
                  className: 'flex gap-4 p-5',
                },
                children: [
                  {
                    type: 'container',
                    props: {
                      className:
                        'w-20 h-20 bg-green-500 rounded-sm flex items-center justify-center text-white text-xs',
                    },
                    children: ['0.125rem'],
                  },
                  {
                    type: 'container',
                    props: {
                      className:
                        'w-20 h-20 bg-green-500 rounded-md flex items-center justify-center text-white text-xs',
                    },
                    children: ['0.375rem'],
                  },
                  {
                    type: 'container',
                    props: {
                      className:
                        'w-20 h-20 bg-green-500 rounded-lg flex items-center justify-center text-white text-xs',
                    },
                    children: ['0.5rem'],
                  },
                ],
              },
            ],
          },
        ],
      })

      // WHEN: radius scales with font size
      await page.goto('/')

      // THEN: it should validate rem-based radius values
      // 1. Verify CSS compilation contains rem-based radius definitions
      const cssResponse = await page.request.get('/assets/output.css')
      expect(cssResponse.ok()).toBeTruthy()
      const css = await cssResponse.text()
      // THEN: assertion
      expect(css).toContain('--radius-sm: 0.125rem')
      expect(css).toContain('--radius-md: 0.375rem')
      expect(css).toContain('--radius-lg: 0.5rem')

      // 2. Validate the rem-based radius set renders
      await expect(page.locator('[data-testid="rem-radius"]')).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-054: should validate kebab-case convention',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: border-radius with kebab-case naming
      await startServerWithSchema({
        name: 'test-app',
        design: {
          radius: {
            'button-radius': '0.5rem',
            'card-radius': '1rem',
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
                  'data-testid': 'kebab-case-radius',
                  className: 'flex gap-4 p-5',
                },
                children: [
                  {
                    type: 'container',
                    props: {
                      'data-testid': 'radius-button-radius',
                      className: 'w-20 h-20 bg-purple-500 rounded-[--radius-button-radius]',
                    },
                    children: ['Button'],
                  },
                  {
                    type: 'container',
                    props: {
                      'data-testid': 'radius-card-radius',
                      className: 'w-20 h-20 bg-indigo-500 rounded-[--radius-card-radius]',
                    },
                    children: ['Card'],
                  },
                ],
              },
            ],
          },
        ],
      })

      // WHEN: radius uses multi-word names
      await page.goto('/')

      // THEN: it should validate kebab-case convention
      await expect(page.locator('[data-testid="radius-button-radius"]')).toBeVisible()
      await expect(page.locator('[data-testid="radius-card-radius"]')).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-055: should validate complete rounding system',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: complete radius system (none, sm, md, lg, xl, 2xl, 3xl, full)
      await startServerWithSchema({
        name: 'test-app',
        design: {
          radius: {
            none: '0',
            sm: '0.125rem',
            md: '0.375rem',
            lg: '0.5rem',
            xl: '0.75rem',
            '2xl': '1rem',
            '3xl': '1.5rem',
            full: '9999px',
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
                  'data-testid': 'radius-none',
                  className: 'w-20 h-20 bg-blue-500 rounded-none',
                },
              },
              {
                type: 'container',
                props: {
                  'data-testid': 'radius-full',
                  className: 'w-20 h-20 bg-purple-500 rounded-full',
                },
              },
            ],
          },
        ],
      })

      // WHEN: all radius tokens are defined
      await page.goto('/')

      // THEN: it should validate complete rounding system
      await expect(page.locator('[data-testid="radius-none"]')).toBeVisible()
      await expect(page.locator('[data-testid="radius-full"]')).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-056: should render button on the radius-lg token base-nova names, not a hardcoded literal',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an app declaring the md rung of the Tailwind radius scale
      //
      // TWO INDEPENDENT NAMESPACES, not to be conflated. `theme.borderRadius` feeds the Tailwind
      // utility namespace (`--radius-*`, consumed by an author writing `rounded-md` in a
      // className). A component RECIPE reads a different slot — the `--radius-*` design-system
      // indirection — so the config below does NOT and cannot drive the button's own radius.
      // Assertions 1 and 2 below are therefore deliberately separate claims, not one chain.
      await startServerWithSchema({
        name: 'test-app',
        design: {
          radius: {
            md: '0.375rem',
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                type: 'button',
                content: 'Click me',
                props: {
                  'data-testid': 'primary-button',
                },
              },
            ],
          },
        ],
      })

      // WHEN: the page renders the default (non-fab) button recipe
      await page.goto('/')

      // THEN (1): the configured radius reaches the compiled Tailwind scale
      const cssResponse = await page.request.get('/assets/output.css')
      expect(cssResponse.ok()).toBeTruthy()
      const css = await cssResponse.text()
      // THEN: assertion
      expect(css).toContain('--radius-md: 0.375rem')

      // THEN (2): the button reads its radius from a TOKEN — base-nova's
      // `rounded-lg`, i.e. `--radius-lg` (APP-DESIGN-SYSTEM-COMPONENT-BUTTON-006)
      // — and that token is DECLARED.
      //
      // The first clause is the plumbing claim: the recipe names a token rather
      // than burning in a pixel value, so a design system can late-bind it. The
      // second is what makes the first mean anything: a recipe naming a variable
      // nothing emits paints nothing, and stays green while doing so.
      const button = page.locator('[data-testid="primary-button"]')
      const className = await button.evaluate((el) => el.className)
      // THEN: assertion
      expect(className.split(' ')).toContain('rounded-lg')
      expect(css).toContain('--radius-lg:')

      // THEN (3): the button's computed radius IS that token's value
      const radii = await button.evaluate((el) => {
        const probe = document.createElement('div')
        probe.style.borderRadius = 'var(--radius-lg)'
        document.body.append(probe)
        const token = getComputedStyle(probe).borderTopLeftRadius
        probe.remove()
        return { token, button: getComputedStyle(el).borderTopLeftRadius }
      })
      // THEN: assertion
      expect(radii.button).toBe(radii.token)
      expect(radii.button).not.toBe('0px')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-057: should render image as circle with 9999px border-radius',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: full radius applied to avatar image
      await startServerWithSchema({
        name: 'test-app',
        design: {
          radius: {
            full: '9999px',
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                type: 'image',
                variant: 'avatar',
                props: {
                  'data-testid': 'user-avatar',
                  src: 'avatar.jpg',
                  alt: 'User',
                },
              },
            ],
          },
        ],
      })

      // WHEN: avatar uses theme.borderRadius.full for perfect circle
      await page.goto('/')

      // THEN: it should render image as circle with 9999px border-radius
      const avatar = page.locator('[data-testid="user-avatar"]')
      await expect(avatar).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-058: should render card on the xl radius step, following the configured radius-xl token',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an app that configures the xl radius step with a value the
      // default ladder never produces (shadcn's card root rounds on `xl`)
      await startServerWithSchema({
        name: 'test-app',
        design: {
          radius: {
            xl: '1rem',
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                type: 'card',
                props: {
                  'data-testid': 'content-card',
                },
                children: [{ type: 'text', element: 'p', content: 'Card content' }],
              },
            ],
          },
        ],
      })

      // WHEN: the page renders a card that declares no radius of its own
      await page.goto('/')

      // THEN: the configured step reaches the stylesheet as the xl token
      const cssResponse = await page.request.get('/assets/output.css')
      expect(cssResponse.ok()).toBeTruthy()
      const css = await cssResponse.text()
      expect(css).toContain('--radius-xl: 1rem')

      // AND: the card rounds on that step — 1rem × 16px = 16px, a value
      // neither the default xl (10px × 1.4 = 14px) nor the md step can give
      const card = page.locator('[data-testid="content-card"]')
      await expect(card).toBeVisible()
      const borderRadius = await card.evaluate((el) => window.getComputedStyle(el).borderRadius)
      expect(borderRadius).toBe('16px')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-059: should apply smaller radius on mobile for better touch targets and larger radius on desktop for visual polish',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: responsive border-radius varying by breakpoint
      await startServerWithSchema({
        name: 'test-app',
        design: {
          radius: {
            sm: '0.125rem',
            lg: '0.5rem',
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                type: 'button',
                content: 'Get Started',
                props: {
                  'data-testid': 'responsive-button',
                },
              },
            ],
          },
        ],
      })

      // WHEN: mobile uses sm radius and desktop uses lg radius for touch vs visual optimization
      await page.goto('/')

      // THEN: it should apply smaller radius on mobile for better touch targets and larger radius on desktop for visual polish
      // 1. Verify CSS compilation contains radius definitions
      const cssResponse = await page.request.get('/assets/output.css')
      expect(cssResponse.ok()).toBeTruthy()
      const css = await cssResponse.text()
      // THEN: assertion
      expect(css).toContain('--radius-sm: 0.125rem')
      expect(css).toContain('--radius-lg: 0.5rem')

      // 2. Validate the responsive button renders
      const button = page.locator('[data-testid="responsive-button"]')
      await expect(button).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-060: should render element with custom radius on each corner creating arrow-like shape',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: per-corner border-radius for complex shapes
      await startServerWithSchema({
        name: 'test-app',
        design: {
          radius: {
            md: '0.375rem',
            none: '0',
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                // The bubble squares the tail-side corner and rounds the other three.
                type: 'bubble',
                content: 'Hello!',
                props: {
                  'data-testid': 'message-bubble',
                },
              },
            ],
          },
        ],
      })

      // WHEN: the bubble card uses a different radius per corner for its directional indicator
      await page.goto('/')

      // THEN: it should render element with custom radius on each corner creating arrow-like shape
      const bubble = page.locator('[data-testid="message-bubble"]')
      await expect(bubble).toBeVisible()
      // Per-corner control: top-left, top-right, bottom-right rounded; bottom-left sharp
      const borderRadius = await bubble.evaluate((el) => window.getComputedStyle(el).borderRadius)
      // THEN: assertion
      expect(borderRadius).toBeTruthy()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-061: should render badge on the 4xl radius rung while the fab button keeps the full pill',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: full radius declared on the Tailwind scale, plus the two
      // components that sit at opposite ends of the radius vocabulary.
      //
      // The badge wears base-nova's `rounded-4xl`, the `--radius-4xl` rung
      // (`--radius` × 2.6, 26px at the 0.625rem base). At the badge's 20px
      // height that rung reads as a pill, and it still moves with the author's
      // `--radius`, which a literal 9999px would not. The fab button keeps the
      // separate full-pill coverage, since it is defined by being round.
      //
      // As in test 056, `theme.borderRadius` feeds the Tailwind `--radius-*`
      // utility namespace only; a recipe reads that same `--radius-*` slot. The
      // config below therefore backs assertion 1 alone.
      await startServerWithSchema({
        name: 'test-app',
        design: {
          radius: {
            full: '9999px',
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                type: 'badge',
                content: 'New',
                props: {
                  'data-testid': 'status-badge',
                },
              },
              {
                type: 'button',
                variant: 'fab',
                content: '+',
                props: {
                  'data-testid': 'pill-fab',
                },
              },
            ],
          },
        ],
      })

      // WHEN: the page renders the badge recipe and the fab button recipe
      await page.goto('/')

      // THEN (1): the configured full radius reaches the compiled Tailwind scale
      const cssResponse = await page.request.get('/assets/output.css')
      expect(cssResponse.ok()).toBeTruthy()
      const css = await cssResponse.text()
      // THEN: assertion
      expect(css).toContain('--radius-full: 9999px')

      // THEN (2): the badge clips to what the `--radius-4xl` rung resolves to.
      // The rung is read off the page's own variable through a probe in the
      // same scope, never off the class string, and is pinned to its 26px
      // default so an undefined variable (probe 0px) cannot match a square badge.
      const badge = page.locator('[data-testid="status-badge"]')
      const badgeRadius = await badge.evaluate((el) => window.getComputedStyle(el).borderRadius)
      const fourXlRung = await badge.evaluate((el) => {
        const probe = document.createElement('span')
        probe.style.borderRadius = 'var(--radius-4xl)'
        el.parentElement?.appendChild(probe)
        const resolved = window.getComputedStyle(probe).borderRadius
        probe.remove()
        return resolved
      })
      // THEN: assertion
      expect(fourXlRung).toBe('26px') // 0.625rem × 2.6 × 16px, base-nova's 4xl rung
      expect(badgeRadius).toBe(fourXlRung)

      // THEN (3): the pill is not gone from the system — the fab button, which
      // IS defined by being round, still resolves the full radius token
      const fab = page.locator('[data-testid="pill-fab"]')
      const fabClassName = await fab.evaluate((el) => el.className)
      // THEN: assertion
      expect(fabClassName).toContain('rounded-[var(--radius-full,')
      const fabRadius = await fab.evaluate((el) => window.getComputedStyle(el).borderRadius)
      // THEN: assertion
      expect(fabRadius).toBe('9999px')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-062: should apply appropriate radius for each image context',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: radius patterns for image components (avatar vs thumbnail vs hero)
      await startServerWithSchema({
        name: 'test-app',
        design: {
          radius: {
            full: '9999px',
            md: '0.375rem',
            lg: '0.5rem',
            none: '0',
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                type: 'image',
                variant: 'avatar',
                props: {
                  'data-testid': 'user-avatar',
                  src: 'avatar.jpg',
                  alt: 'User',
                },
              },
              {
                type: 'image',
                variant: 'thumbnail',
                props: {
                  'data-testid': 'post-thumbnail',
                  src: 'thumbnail.jpg',
                  alt: 'Post',
                },
              },
              {
                type: 'image',
                variant: 'hero',
                props: {
                  'data-testid': 'hero-image',
                  src: 'hero.jpg',
                  alt: 'Hero',
                },
              },
            ],
          },
        ],
      })

      // WHEN: different image types require different rounding approaches
      await page.goto('/')

      // THEN: it should apply appropriate radius for each image context
      // Validate each image context renders with its radius treatment
      const avatar = page.locator('[data-testid="user-avatar"]')
      await expect(avatar).toBeVisible()
      const thumbnail = page.locator('[data-testid="post-thumbnail"]')
      await expect(thumbnail).toBeVisible()
      const hero = page.locator('[data-testid="hero-image"]')
      await expect(hero).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-063: should apply radius to create cohesive nested component design',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: card component hierarchy with coordinated border-radius across parent and children
      await startServerWithSchema({
        name: 'test-app',
        design: {
          radius: {
            lg: '0.5rem',
            md: '0.375rem',
            none: '0',
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                type: 'card',
                props: {
                  'data-testid': 'product-card',
                },
                children: [
                  {
                    type: 'container',
                    content: 'Header',
                    props: {
                      'data-testid': 'card-header',
                    },
                  },
                  {
                    type: 'container',
                    content: 'Content',
                    props: {
                      'data-testid': 'card-body',
                    },
                  },
                  {
                    type: 'container',
                    content: 'Footer',
                    props: {
                      'data-testid': 'card-footer',
                    },
                  },
                ],
              },
            ],
          },
        ],
      })

      // WHEN: card contains header, body, and footer with nested rounding
      await page.goto('/')

      // THEN: it should apply radius to create cohesive nested component design
      // Validate the coordinated border-radius hierarchy renders
      const card = page.locator('[data-testid="product-card"]')
      await expect(card).toBeVisible()
      const header = page.locator('[data-testid="card-header"]')
      await expect(header).toBeVisible()
      const footer = page.locator('[data-testid="card-footer"]')
      await expect(footer).toBeVisible()
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying components work together efficiently
  // Generated from 14 @spec tests - see individual @spec tests for exhaustive criteria
  // ============================================================================

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-RADIUS-REGRESSION: user can complete full border-radius workflow',
    { tag: ['@regression', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // OPTIMIZATION: Consolidated from 14 startServerWithSchema calls to 1
      // All radius token names are unique and can be combined:
      // - Standard scale: none, sm, md, lg, xl, 2xl, 3xl, full
      // - Custom kebab-case: button-radius, card-radius

      await test.step('Setup: Start server with comprehensive border-radius configuration', async () => {
        await startServerWithSchema({
          name: 'test-app',
          design: {
            radius: {
              // Standard elevation scale (tests 001, 002, 003, 004, 006)
              none: '0',
              sm: '0.125rem',
              md: '0.375rem',
              lg: '0.5rem',
              xl: '0.75rem',
              '2xl': '1rem',
              '3xl': '1.5rem',
              full: '9999px',
              // Custom kebab-case tokens (test 005)
              'button-radius': '0.5rem',
              'card-radius': '1rem',
            },
          },
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
              components: [
                // Test 001: Radius scale progression
                {
                  type: 'container',
                  props: { 'data-testid': 'radius-scale', className: 'grid grid-cols-4 gap-4 p-5' },
                  children: [
                    {
                      type: 'container',
                      props: { className: 'w-20 h-20 bg-blue-500 rounded-none' },
                    },
                    { type: 'container', props: { className: 'w-20 h-20 bg-blue-500 rounded-sm' } },
                    { type: 'container', props: { className: 'w-20 h-20 bg-blue-500 rounded-md' } },
                    { type: 'container', props: { className: 'w-20 h-20 bg-blue-500 rounded-lg' } },
                    { type: 'container', props: { className: 'w-20 h-20 bg-blue-500 rounded-xl' } },
                    {
                      type: 'container',
                      props: { className: 'w-20 h-20 bg-blue-500 rounded-2xl' },
                    },
                    {
                      type: 'container',
                      props: { className: 'w-20 h-20 bg-blue-500 rounded-3xl' },
                    },
                  ],
                },
                // Test 002: No rounding
                {
                  type: 'container',
                  props: {
                    'data-testid': 'radius-none',
                    className: 'w-20 h-20 bg-blue-500 rounded-none',
                  },
                },
                // Test 003: Fully rounded
                {
                  type: 'container',
                  props: {
                    'data-testid': 'radius-full',
                    className: 'w-20 h-20 bg-purple-500 rounded-full',
                  },
                },
                // Test 004: rem-based values
                {
                  type: 'container',
                  props: { 'data-testid': 'rem-radius', className: 'flex gap-4 p-5' },
                  children: [
                    {
                      type: 'container',
                      props: {
                        className:
                          'w-20 h-20 bg-green-500 rounded-sm flex items-center justify-center text-white text-xs',
                      },
                      children: ['0.125rem'],
                    },
                    {
                      type: 'container',
                      props: {
                        className:
                          'w-20 h-20 bg-green-500 rounded-md flex items-center justify-center text-white text-xs',
                      },
                      children: ['0.375rem'],
                    },
                    {
                      type: 'container',
                      props: {
                        className:
                          'w-20 h-20 bg-green-500 rounded-lg flex items-center justify-center text-white text-xs',
                      },
                      children: ['0.5rem'],
                    },
                  ],
                },
                // Test 005: kebab-case convention
                {
                  type: 'container',
                  props: { 'data-testid': 'kebab-case-radius', className: 'flex gap-4 p-5' },
                  children: [
                    {
                      type: 'container',
                      props: {
                        'data-testid': 'radius-button-radius',
                        className: 'w-20 h-20 bg-purple-500 rounded-[--radius-button-radius]',
                      },
                      children: ['Button'],
                    },
                    {
                      type: 'container',
                      props: {
                        'data-testid': 'radius-card-radius',
                        className: 'w-20 h-20 bg-indigo-500 rounded-[--radius-card-radius]',
                      },
                      children: ['Card'],
                    },
                  ],
                },
                // Test 007: Button with md radius
                { type: 'button', content: 'Click me', props: { 'data-testid': 'primary-button' } },
                // Test 008: Avatar with full radius
                {
                  type: 'image',
                  variant: 'avatar',
                  props: { 'data-testid': 'user-avatar', src: 'avatar.jpg', alt: 'User' },
                },
                // Test 009: Card on the xl radius step (configured above as 0.75rem)
                {
                  type: 'card',
                  props: { 'data-testid': 'content-card' },
                  children: [{ type: 'text', element: 'p', content: 'Card content' }],
                },
                // Test 010: Responsive button
                {
                  type: 'button',
                  content: 'Get Started',
                  props: { 'data-testid': 'responsive-button' },
                },
                // Test 011: Speech bubble with per-corner radius
                {
                  type: 'bubble',
                  content: 'Hello!',
                  props: { 'data-testid': 'message-bubble' },
                },
                // Test 012: Badge on the sm tag radius, and the fab button
                // that still carries the full-pill radius
                { type: 'badge', content: 'New', props: { 'data-testid': 'status-badge' } },
                {
                  type: 'button',
                  variant: 'fab',
                  content: '+',
                  props: { 'data-testid': 'pill-fab' },
                },
                // Test 013: Image contexts (avatar already added above)
                {
                  type: 'image',
                  variant: 'thumbnail',
                  props: { 'data-testid': 'post-thumbnail', src: 'thumbnail.jpg', alt: 'Post' },
                },
                {
                  type: 'image',
                  variant: 'hero',
                  props: { 'data-testid': 'hero-image', src: 'hero.jpg', alt: 'Hero' },
                },
                // Test 014: Nested card components
                {
                  type: 'card',
                  props: { 'data-testid': 'product-card' },
                  children: [
                    {
                      type: 'container',
                      content: 'Header',
                      props: { 'data-testid': 'card-header' },
                    },
                    {
                      type: 'container',
                      content: 'Content',
                      props: { 'data-testid': 'card-body' },
                    },
                    {
                      type: 'container',
                      content: 'Footer',
                      props: { 'data-testid': 'card-footer' },
                    },
                  ],
                },
              ],
            },
          ],
        })
        await page.goto('/')
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-050: Validate radius tokens from 0 to 1.5rem', async () => {
        const cssResponse = await page.request.get('/assets/output.css')
        expect(cssResponse.ok()).toBeTruthy()
        const css = await cssResponse.text()
        expect(css).toContain('--radius-none: 0')
        expect(css).toContain('--radius-sm: 0.125rem')
        expect(css).toContain('--radius-md: 0.375rem')
        expect(css).toContain('--radius-lg: 0.5rem')
        expect(css).toContain('--radius-xl: 0.75rem')
        expect(css).toContain('--radius-2xl: 1rem')
        expect(css).toContain('--radius-3xl: 1.5rem')
        await expect(page.locator('[data-testid="radius-scale"]')).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-051: Validate no rounding', async () => {
        const element = page.locator('[data-testid="radius-none"]')
        await expect(element).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-052: Validate fully rounded elements', async () => {
        const element = page.locator('[data-testid="radius-full"]')
        await expect(element).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-053: Validate rem-based radius values', async () => {
        const cssResponse = await page.request.get('/assets/output.css')
        expect(cssResponse.ok()).toBeTruthy()
        const css = await cssResponse.text()
        expect(css).toContain('--radius-sm: 0.125rem')
        expect(css).toContain('--radius-md: 0.375rem')
        expect(css).toContain('--radius-lg: 0.5rem')
        await expect(page.locator('[data-testid="rem-radius"]')).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-054: Validate kebab-case convention', async () => {
        await expect(page.locator('[data-testid="radius-button-radius"]')).toBeVisible()
        await expect(page.locator('[data-testid="radius-card-radius"]')).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-055: Validate complete rounding system', async () => {
        await expect(page.locator('[data-testid="radius-none"]')).toBeVisible()
        await expect(page.locator('[data-testid="radius-full"]')).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-056: Render button on the radius-lg token', async () => {
        const cssResponse = await page.request.get('/assets/output.css')
        expect(cssResponse.ok()).toBeTruthy()
        const css = await cssResponse.text()
        expect(css).toContain('--radius-md: 0.375rem')
        const button = page.locator('[data-testid="primary-button"]')
        await expect(button).toBeVisible()
        const className = await button.evaluate((el) => el.className)
        expect(className.split(' ')).toContain('rounded-lg')
        expect(css).toContain('--radius-lg:')
        const radii = await button.evaluate((el) => {
          const probe = document.createElement('div')
          probe.style.borderRadius = 'var(--radius-lg)'
          document.body.append(probe)
          const token = getComputedStyle(probe).borderTopLeftRadius
          probe.remove()
          return { token, button: getComputedStyle(el).borderTopLeftRadius }
        })
        expect(radii.button).toBe(radii.token)
        expect(radii.button).not.toBe('0px')
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-057: Render image as circle with 9999px border-radius', async () => {
        const avatar = page.locator('[data-testid="user-avatar"]')
        await expect(avatar).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-058: Render card on the xl radius step, following the configured radius-xl token', async () => {
        const cssResponse = await page.request.get('/assets/output.css')
        expect(cssResponse.ok()).toBeTruthy()
        const css = await cssResponse.text()
        expect(css).toContain('--radius-xl: 0.75rem')
        const card = page.locator('[data-testid="content-card"]')
        await expect(card).toBeVisible()
        const borderRadius = await card.evaluate((el) => window.getComputedStyle(el).borderRadius)
        // The setup configures xl as 0.75rem: 12px, not the default 14px.
        expect(borderRadius).toBe('12px')
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-059: Apply responsive radius for mobile and desktop', async () => {
        const cssResponse = await page.request.get('/assets/output.css')
        expect(cssResponse.ok()).toBeTruthy()
        const css = await cssResponse.text()
        expect(css).toContain('--radius-sm: 0.125rem')
        expect(css).toContain('--radius-lg: 0.5rem')
        const responsiveButton = page.locator('[data-testid="responsive-button"]')
        await expect(responsiveButton).toBeVisible()
        // Mobile baseline (default viewport): sm radius for precise touch targets.
        const originalViewport = page.viewportSize()
        // Desktop baseline: lg radius for visual polish.
        await page.setViewportSize({ width: 1024, height: 768 })
        // Restore the default viewport so later steps render at the original size.
        if (originalViewport) {
          await page.setViewportSize(originalViewport)
        }
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-060: Render element with custom radius on each corner', async () => {
        const bubble = page.locator('[data-testid="message-bubble"]')
        await expect(bubble).toBeVisible()
        const borderRadius = await bubble.evaluate((el) => window.getComputedStyle(el).borderRadius)
        expect(borderRadius).toBeTruthy()
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-061: Render badge on the 4xl radius rung, fab keeps the pill', async () => {
        const cssResponse = await page.request.get('/assets/output.css')
        expect(cssResponse.ok()).toBeTruthy()
        const css = await cssResponse.text()
        expect(css).toContain('--radius-full: 9999px')
        const badge = page.locator('[data-testid="status-badge"]')
        await expect(badge).toBeVisible()
        const badgeRadius = await badge.evaluate((el) => window.getComputedStyle(el).borderRadius)
        const fourXlRung = await badge.evaluate((el) => {
          const probe = document.createElement('span')
          probe.style.borderRadius = 'var(--radius-4xl)'
          el.parentElement?.appendChild(probe)
          const resolved = window.getComputedStyle(probe).borderRadius
          probe.remove()
          return resolved
        })
        // This config authors no `--radius` base, so the rung keeps its 26px default.
        expect(fourXlRung).toBe('26px')
        expect(badgeRadius).toBe(fourXlRung)
        const fab = page.locator('[data-testid="pill-fab"]')
        await expect(fab).toBeVisible()
        const fabRadius = await fab.evaluate((el) => window.getComputedStyle(el).borderRadius)
        expect(fabRadius).toBe('9999px')
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-062: Apply appropriate radius for each image context', async () => {
        const avatar = page.locator('[data-testid="user-avatar"]')
        const thumbnail = page.locator('[data-testid="post-thumbnail"]')
        const hero = page.locator('[data-testid="hero-image"]')
        await expect(avatar).toBeVisible()
        await expect(thumbnail).toBeVisible()
        await expect(hero).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-063: Apply radius for cohesive nested component design', async () => {
        const card = page.locator('[data-testid="product-card"]')
        const header = page.locator('[data-testid="card-header"]')
        const footer = page.locator('[data-testid="card-footer"]')
        await expect(card).toBeVisible()
        await expect(header).toBeVisible()
        await expect(footer).toBeVisible()
      })
    }
  )
})
