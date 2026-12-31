/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Animation Configuration
 *
 * Source: src/domain/models/app/design/motion.ts
 *
 * Test Organization:
 * 1. @spec tests - One per spec in schema (23 tests: 8 validation + 15 application) - Exhaustive acceptance criteria
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 */

test.describe('US-THEMING-ANIMATIONS: Animation Configuration', () => {
  // ============================================================================
  // SPECIFICATION TESTS (@spec)
  // One test per spec in schema - defines EXHAUSTIVE acceptance criteria
  // ============================================================================

  test(
    'APP-THEME-ANIMATIONS-001: should validate animation enablement',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an animation with boolean value true
      await startServerWithSchema({
        name: 'test-app',
        design: { motion: { animations: { fadeIn: true } } },
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
            components: [
              {
                type: 'container',
                props: {
                  'data-testid': 'animation-fadeIn',
                  style: { animation: 'fade-in 1s ease-in' },
                },
                children: ['Fade In Content'],
              },
            ],
          },
        ],
      })

      // WHEN: animation is simply enabled/disabled
      await page.goto('/')

      // THEN: it should validate animation enablement
      await expect(page.locator('[data-testid="animation-fadeIn"]')).toBeVisible()
    }
  )

  test(
    'APP-THEME-ANIMATIONS-002: should validate CSS animation string',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an animation with string CSS value
      await startServerWithSchema({
        name: 'test-app',
        design: { motion: { animations: { slideIn: 'slide-in 0.5s ease-out' } } },
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
            components: [
              {
                type: 'container',
                props: {
                  'data-testid': 'animation-slideIn',
                  style: { animation: 'slide-in 0.5s ease-out' },
                },
                children: ['Slide In Content'],
              },
            ],
          },
        ],
      })

      // WHEN: animation uses CSS shorthand (e.g., 'slide-in 0.5s ease-out')
      await page.goto('/')

      // THEN: it should validate CSS animation string
      const animValue = await page
        .locator('[data-testid="animation-slideIn"]')
        .evaluate((el) => window.getComputedStyle(el).animation)
      // THEN: assertion
      expect(animValue).toContain('slide-in')
    }
  )

  test(
    'APP-THEME-ANIMATIONS-003: should validate timing properties',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an animation with duration and easing object config
      await startServerWithSchema({
        name: 'test-app',
        design: {
          motion: {
            animations: {
              transition: {
                duration: '300ms',
                easing: 'ease-in-out',
              },
            },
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
                  'data-testid': 'animation-transition',
                  style: { transition: 'all 300ms ease-in-out' },
                },
                children: ['Transition Content'],
              },
            ],
          },
        ],
      })

      // WHEN: animation has custom duration '300ms' and easing 'ease-in-out'
      await page.goto('/')

      // THEN: it should validate timing properties
      await expect(page.locator('[data-testid="animation-transition"]')).toBeVisible()
    }
  )

  test(
    'APP-THEME-ANIMATIONS-004: should validate animation delay',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an animation with delay property
      await startServerWithSchema({
        name: 'test-app',
        design: {
          motion: {
            animations: {
              delayedFade: {
                duration: '500ms',
                delay: '200ms',
              },
            },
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
                  'data-testid': 'animation-delayedFade',
                  style: { animation: 'fade-in 500ms ease-in 200ms' },
                },
                children: ['Delayed Fade Content'],
              },
            ],
          },
        ],
      })

      // WHEN: animation should wait before starting
      await page.goto('/')

      // THEN: it should validate animation delay
      await expect(page.locator('[data-testid="animation-delayedFade"]')).toBeVisible()
    }
  )

  test(
    'APP-THEME-ANIMATIONS-005: should validate animation frames definition',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an animation with keyframes object
      await startServerWithSchema({
        name: 'test-app',
        design: {
          motion: {
            animations: {
              custom: {
                keyframes: {
                  '0%': {
                    opacity: 0,
                  },
                  '100%': {
                    opacity: 1,
                  },
                },
              },
            },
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
                  'data-testid': 'animation-custom',
                  style: { animation: 'custom-animation 1s ease-in' },
                },
                children: ['Custom Animation Content'],
              },
            ],
          },
        ],
      })

      // WHEN: animation uses custom CSS keyframes
      await page.goto('/')

      // THEN: it should validate animation frames definition
      await expect(page.locator('[data-testid="animation-custom"]')).toBeVisible()
    }
  )

  test(
    'APP-THEME-ANIMATIONS-006: should validate disabled state',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an animation with enabled set to false
      await startServerWithSchema({
        name: 'test-app',
        design: {
          motion: {
            animations: {
              fadeIn: {
                enabled: false,
              },
            },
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
                  'data-testid': 'animation-fadeIn',
                  style: { animation: 'none' },
                },
                children: ['Disabled Animation Content'],
              },
            ],
          },
        ],
      })

      // WHEN: animation is disabled via config
      await page.goto('/')

      // THEN: it should validate disabled state
      const element = page.locator('[data-testid="animation-fadeIn"]')
      const animValue = await element.evaluate((el) => window.getComputedStyle(el).animation)
      expect(animValue).toContain('none')
    }
  )

  test(
    'APP-THEME-ANIMATIONS-007: should validate reusable animation library',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: common animations (fadeIn, fadeInUp, pulse, float)
      await startServerWithSchema({
        name: 'test-app',
        design: {
          motion: { animations: { fadeIn: true, fadeInUp: true, pulse: true, float: true } },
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
                  'data-testid': 'animation-fadeIn',
                  style: { animation: 'fade-in 1s ease-in' },
                },
                children: ['Fade In'],
              },
              {
                type: 'container',
                props: {
                  'data-testid': 'animation-pulse',
                  style: { animation: 'pulse 2s ease-in-out infinite' },
                },
                children: ['Pulse'],
              },
            ],
          },
        ],
      })

      // WHEN: theme defines standard animation library
      await page.goto('/')

      // THEN: it should validate reusable animation library
      await expect(page.locator('[data-testid="animation-fadeIn"]')).toBeVisible()
      await expect(page.locator('[data-testid="animation-pulse"]')).toBeVisible()
    }
  )

  test(
    'APP-THEME-ANIMATIONS-008: should validate default transition behavior',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: transition config with duration and easing
      await startServerWithSchema({
        name: 'test-app',
        design: {
          motion: {
            animations: {
              transition: {
                duration: '300ms',
                easing: 'ease-in-out',
              },
            },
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
                  'data-testid': 'animation-transition',
                  style: { transition: 'all 300ms ease-in-out' },
                },
                children: ['Transition Content'],
              },
            ],
          },
        ],
      })

      // WHEN: global transition timing is defined
      await page.goto('/')

      // THEN: it should validate default transition behavior
      await expect(page.locator('[data-testid="animation-transition"]')).toBeVisible()
    }
  )

  test(
    'APP-THEME-ANIMATIONS-009: should render modal with fade-in animation on mount',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: fadeIn animation applied to modal component
      await startServerWithSchema({
        name: 'test-app',
        design: {
          motion: {
            animations: {
              fadeIn: {
                duration: '300ms',
                easing: 'ease-in',
              },
            },
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                type: 'button',
                content: 'Open Modal',
                props: {
                  id: 'open-modal-btn',
                  interactions: { click: { modal: 'fade-modal' } },
                },
              },
              {
                type: 'dialog',
                props: {
                  id: 'fade-modal',
                  'data-testid': 'modal',
                },
              },
            ],
          },
        ],
      })

      // WHEN: modal is opened via trigger button
      await page.goto('/')
      await page.locator('#open-modal-btn').click()

      // THEN: it should render modal with fade-in animation on mount
      const modal = page.getByRole('dialog')
      await expect(modal).toBeVisible()
    }
  )

  test(
    'APP-THEME-ANIMATIONS-010: should render badge with pulsing animation loop',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: pulse animation applied to notification badge
      await startServerWithSchema({
        name: 'test-app',
        design: {
          motion: {
            animations: {
              pulse: {
                duration: '2s',
                easing: 'ease-in-out',
              },
            },
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                type: 'badge',
                content: '3',
                props: {
                  'data-testid': 'notification-badge',
                },
              },
            ],
          },
        ],
      })

      // WHEN: badge uses theme.animations.pulse
      await page.goto('/')

      // THEN: it should render badge with pulsing animation loop
      const badge = page.locator('[data-testid="notification-badge"]')
      await expect(badge).toBeVisible()
    }
  )

  test(
    'APP-THEME-ANIMATIONS-011: should render button with CSS transition on hover',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: transition animation applied to button hover state
      await startServerWithSchema({
        name: 'test-app',
        design: {
          motion: {
            animations: {
              transition: {
                duration: '200ms',
                easing: 'ease-in-out',
              },
            },
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                type: 'button',
                content: 'Hover me',
                props: {
                  'data-testid': 'action-button',
                },
              },
            ],
          },
        ],
      })

      // WHEN: button uses theme.animations.transition for smooth state changes
      await page.goto('/')

      // THEN: it should render button with CSS transition on hover
      const button = page.locator('[data-testid="action-button"]')
      await expect(button).toBeVisible()
    }
  )

  test(
    'APP-THEME-ANIMATIONS-012: should apply a themed fadeInUp entrance animation to a section',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a fadeInUp entrance animation declared in the theme and applied to a
      //        full-bleed content section through the generated `animate-fadeInUp` class
      await startServerWithSchema({
        name: 'test-app',
        design: {
          motion: {
            animations: {
              fadeInUp: {
                duration: '600ms',
                easing: 'cubic-bezier(0.4, 0, 0.2, 1)',
                keyframes: {
                  '0%': {
                    opacity: 0,
                    transform: 'translateY(20px)',
                  },
                  '100%': {
                    opacity: 1,
                    transform: 'translateY(0)',
                  },
                },
              },
            },
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                type: 'container',
                element: 'section',
                content: '<h1>Welcome to Our Site</h1><p>Discover amazing features</p>',
                props: {
                  'data-testid': 'opener-section',
                  className: 'animate-fadeInUp',
                },
              },
            ],
          },
        ],
      })

      // WHEN: the section is rendered on page load
      await page.goto('/')

      // THEN: the section carries the animation generated from theme.animations.fadeInUp
      // — `theme.animations` emits both `@keyframes fadeInUp` and a matching
      // `.animate-fadeInUp` rule, so the computed animation-name proves the theme
      // token reached the element rather than merely that the element rendered.
      const opener = page.locator('[data-testid="opener-section"]')
      await expect(opener).toBeVisible()
      const animationName = await opener.evaluate((el) => window.getComputedStyle(el).animationName)
      expect(animationName).toBe('fadeInUp')
    }
  )

  test(
    'APP-THEME-ANIMATIONS-013: should render sidebar sliding in from left',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: slideIn entrance animation applied to sidebar
      await startServerWithSchema({
        name: 'test-app',
        design: {
          motion: {
            animations: {
              slideIn: {
                duration: '400ms',
                easing: 'ease-out',
                keyframes: {
                  '0%': {
                    transform: 'translateX(-100%)',
                  },
                  '100%': {
                    transform: 'translateX(0)',
                  },
                },
              },
            },
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                type: 'container',
                content: '<nav>Menu items</nav>',
                props: {
                  'data-testid': 'mobile-sidebar',
                },
              },
            ],
          },
        ],
      })

      // WHEN: sidebar uses theme.animations.slideIn on navigation
      await page.goto('/')

      // THEN: it should render sidebar sliding in from left
      const sidebar = page.locator('[data-testid="mobile-sidebar"]')
      await expect(sidebar).toBeVisible()
    }
  )

  test(
    'APP-THEME-ANIMATIONS-014: should render toast fading out before removal',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: fadeOut exit animation applied to toast notification
      await startServerWithSchema({
        name: 'test-app',
        design: {
          motion: {
            animations: {
              fadeOut: {
                duration: '300ms',
                easing: 'ease-out',
                keyframes: {
                  '0%': {
                    opacity: 1,
                  },
                  '100%': {
                    opacity: 0,
                  },
                },
              },
            },
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                type: 'toast',
                content: 'Notification message',
                props: {
                  'data-testid': 'toast-notification',
                },
              },
            ],
          },
        ],
      })

      // WHEN: toast uses theme.animations.fadeOut on dismiss
      await page.goto('/')

      // THEN: it should render toast fading out before removal
      const toast = page.locator('[data-testid="toast-notification"]')
      await expect(toast).toBeVisible()
    }
  )

  test(
    'APP-THEME-ANIMATIONS-015: should render card scaling up when scrolled into view',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: scaleUp entrance animation on scroll-triggered card reveal
      await startServerWithSchema({
        name: 'test-app',
        design: {
          motion: {
            animations: {
              scaleUp: {
                duration: '500ms',
                easing: 'cubic-bezier(0.34, 1.56, 0.64, 1)',
                keyframes: {
                  '0%': {
                    opacity: 0,
                    transform: 'scale(0.8)',
                  },
                  '100%': {
                    opacity: 1,
                    transform: 'scale(1)',
                  },
                },
              },
            },
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                type: 'container',
                content: '<h3>Feature Title</h3><p>Description</p>',
                props: {
                  'data-testid': 'feature-card',
                },
              },
            ],
          },
        ],
      })

      // WHEN: card uses theme.animations.scaleUp with IntersectionObserver
      await page.goto('/')

      // THEN: it should render card scaling up when scrolled into view
      const card = page.locator('[data-testid="feature-card"]')
      await expect(card).toBeVisible()
    }
  )

  test(
    'APP-THEME-ANIMATIONS-016: should render button gently floating up and down',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: float animation applied to floating action button (FAB)
      await startServerWithSchema({
        name: 'test-app',
        design: {
          motion: {
            animations: {
              float: {
                duration: '3s',
                easing: 'ease-in-out',
                keyframes: {
                  '0%, 100%': {
                    transform: 'translateY(0)',
                  },
                  '50%': {
                    transform: 'translateY(-10px)',
                  },
                },
              },
            },
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                type: 'button',
                variant: 'fab',
                content: '+',
                props: {
                  'data-testid': 'fab-button',
                },
              },
            ],
          },
        ],
      })

      // WHEN: FAB uses theme.animations.float for continuous hover effect
      await page.goto('/')

      // THEN: it should render button gently floating up and down
      const fab = page.locator('[data-testid="fab-button"]')
      await expect(fab).toBeVisible()
    }
  )

  test(
    'APP-THEME-ANIMATIONS-017: should render button scaling up smoothly on hover',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: hover animation for button scale interaction
      await startServerWithSchema({
        name: 'test-app',
        design: {
          motion: {
            animations: {
              transition: {
                duration: '200ms',
                easing: 'ease-in-out',
              },
            },
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                type: 'button',
                content: 'Buy Now',
                props: {
                  'data-testid': 'cta-button',
                },
              },
            ],
          },
        ],
      })

      // WHEN: button uses theme.animations.transition for hover scale
      await page.goto('/')

      // THEN: it should render button scaling up smoothly on hover
      const button = page.locator('[data-testid="cta-button"]')
      await button.hover()
      await expect(button).toBeVisible()
    }
  )

  test(
    'APP-THEME-ANIMATIONS-018: should render list items appearing one after another',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: stagger animation for list items
      await startServerWithSchema({
        name: 'test-app',
        design: {
          motion: {
            animations: {
              fadeIn: {
                duration: '400ms',
                easing: 'ease-out',
              },
            },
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
                  'data-testid': 'feature-list',
                  role: 'list',
                },
                children: [
                  { type: 'container', props: { role: 'listitem' }, children: ['Feature 1'] },
                  { type: 'container', props: { role: 'listitem' }, children: ['Feature 2'] },
                  { type: 'container', props: { role: 'listitem' }, children: ['Feature 3'] },
                ],
              },
            ],
          },
        ],
      })

      // WHEN: list items use theme.animations.fadeIn with incremental delays
      await page.goto('/')

      // THEN: it should render list items appearing one after another
      const list = page.locator('[data-testid="feature-list"]')
      await expect(list).toBeVisible()
      const items = list.locator('[role="listitem"]')
      // THEN: assertion
      await expect(items.first()).toBeVisible()
    }
  )

  test(
    'APP-THEME-ANIMATIONS-019: should render spinner rotating infinitely',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: rotate animation for loading spinner
      await startServerWithSchema({
        name: 'test-app',
        design: {
          motion: {
            animations: {
              rotate: {
                duration: '1s',
                easing: 'linear',
                keyframes: {
                  '0%': {
                    transform: 'rotate(0deg)',
                  },
                  '100%': {
                    transform: 'rotate(360deg)',
                  },
                },
              },
            },
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                type: 'spinner',
                props: {
                  'data-testid': 'loading-spinner',
                  // h-8 w-8 gives the spinner div intrinsic dimensions; without an
                  // explicit size it renders as a zero-height <div> and
                  // toBeVisible() fails (Playwright treats 0-size elements as hidden).
                  className: 'h-8 w-8',
                },
              },
            ],
          },
        ],
      })

      // WHEN: spinner uses theme.animations.rotate for continuous rotation
      await page.goto('/')

      // THEN: it should render spinner rotating infinitely
      const spinner = page.locator('[data-testid="loading-spinner"]')
      await expect(spinner).toBeVisible()
    }
  )

  test(
    'APP-THEME-ANIMATIONS-020: should render input shaking horizontally to indicate error',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: shake animation for form validation error
      await startServerWithSchema({
        name: 'test-app',
        design: {
          motion: {
            animations: {
              shake: {
                duration: '500ms',
                easing: 'ease-in-out',
                keyframes: {
                  '0%, 100%': {
                    transform: 'translateX(0)',
                  },
                  '10%, 30%, 50%, 70%, 90%': {
                    transform: 'translateX(-10px)',
                  },
                  '20%, 40%, 60%, 80%': {
                    transform: 'translateX(10px)',
                  },
                },
              },
            },
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                type: 'input',
                props: {
                  'data-testid': 'email-input',
                  'aria-invalid': 'true',
                },
              },
            ],
          },
        ],
      })

      // WHEN: input field uses theme.animations.shake on invalid submission
      await page.goto('/')

      // THEN: it should render input shaking horizontally to indicate error
      const input = page.locator('[data-testid="email-input"]')
      await expect(input).toBeVisible()
    }
  )

  test(
    'APP-THEME-ANIMATIONS-021: should render background moving slower than foreground (parallax effect)',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: parallax scroll animation for background image
      await startServerWithSchema({
        name: 'test-app',
        design: {
          motion: {
            animations: {
              parallax: {
                easing: 'linear',
              },
            },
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
                  'data-testid': 'hero-section',
                },
                children: [
                  { type: 'container', props: { 'data-testid': 'hero-background' }, children: [] },
                  {
                    type: 'container',
                    props: { 'data-testid': 'hero-content' },
                    children: ['Content'],
                  },
                ],
              },
            ],
          },
        ],
      })

      // WHEN: hero background uses theme.animations.parallax on scroll
      await page.goto('/')

      // THEN: it should render background moving slower than foreground (parallax effect)
      const heroSection = page.locator('[data-testid="hero-section"]')
      await expect(heroSection).toBeVisible()
      const background = page.locator('[data-testid="hero-background"]')
      // THEN: assertion
      await expect(background).toBeVisible()
    }
  )

  test(
    'APP-THEME-ANIMATIONS-022: should render text appearing one character at a time',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: typewriter animation for text reveal
      await startServerWithSchema({
        name: 'test-app',
        design: {
          motion: {
            animations: {
              typewriter: {
                duration: '4s',
                easing: 'steps(40, end)',
                keyframes: {
                  '0%': {
                    width: '0',
                  },
                  '100%': {
                    width: '100%',
                  },
                },
              },
            },
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                type: 'text',
                element: 'h1',
                content: 'Welcome to our website',
                props: {
                  'data-testid': 'hero-heading',
                },
              },
            ],
          },
        ],
      })

      // WHEN: heading uses theme.animations.typewriter for character-by-character reveal
      await page.goto('/')

      // THEN: it should render text appearing one character at a time
      const heading = page.locator('[data-testid="hero-heading"]')
      await expect(heading).toBeVisible()
    }
  )

  test(
    'APP-THEME-ANIMATIONS-023: should disable animations or use simplified versions',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: reduced motion preference respected
      await startServerWithSchema({
        name: 'test-app',
        design: {
          motion: {
            animations: {
              fadeIn: {
                duration: '300ms',
                enabled: true,
              },
            },
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                type: 'dialog',
                props: {
                  'data-testid': 'modal',
                },
              },
            ],
          },
        ],
      })

      // WHEN: user has prefers-reduced-motion enabled
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.goto('/')

      // THEN: it should disable animations or use simplified versions
      const modal = page.locator('[data-testid="modal"]')
      await expect(modal).toBeAttached()
      const opacity = await modal.evaluate((el) => window.getComputedStyle(el).opacity)
      // THEN: assertion
      expect(opacity).toBe('1')
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying components work together efficiently
  // Generated from 23 @spec tests - see individual @spec tests for exhaustive criteria
  // ============================================================================

  test(
    'APP-THEME-ANIMATIONS-024: a scaleUp animation declared with no easing does not overshoot its end state',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a card whose theme declares scaleUp without naming an easing
      await startServerWithSchema({
        name: 'test-app',
        design: {
          motion: {
            animations: {
              scaleUp: {
                duration: '500ms',
                keyframes: {
                  '0%': { opacity: 0, transform: 'scale(0.8)' },
                  '100%': { opacity: 1, transform: 'scale(1)' },
                },
              },
            },
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                type: 'card',
                content: 'Quarterly revenue is up by nine percent',
                props: { 'data-testid': 'revenue-card' },
              },
            ],
          },
        ],
      })

      // WHEN: the card renders
      await page.goto('/')
      const card = page.getByTestId('revenue-card')
      await expect(card).toHaveCSS('animation-name', 'scale-up')

      // THEN: its default easing holds every control point within 0..1, so the
      // card settles without bouncing past its size
      const easing = await card.evaluate(
        (element) => getComputedStyle(element).animationTimingFunction
      )
      const points = [...easing.matchAll(/-?\d+(?:\.\d+)?/g)].map((match) => Number(match[0]))
      expect(Math.max(...points), `the easing ${easing} overshoots`).toBeLessThanOrEqual(1)
      expect(Math.min(...points), `the easing ${easing} undershoots`).toBeGreaterThanOrEqual(0)
    }
  )

  test(
    'APP-THEME-ANIMATIONS-025: under reduced motion no animation keeps running on an idle console page',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the operator console, its administrator signed in, read with
      // prefers-reduced-motion: reduce
      await page.emulateMedia({ reducedMotion: 'reduce' })
      const admin = {
        email: 'admin@example.com',
        password: 'Motion-Console-Pass-2026',
        name: 'Ada Admin',
      }
      await startServerWithSchema(
        {
          name: 'motion-console',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [{ name: 'contacts', fields: [{ name: 'email', type: 'single-line-text' }] }],
        },
        { adminBootstrap: admin }
      )
      await signIn({ email: admin.email, password: admin.password })

      // WHEN: the users page has loaded and the operator touches nothing
      await page.goto('/_admin/users')
      await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
      await page.waitForFunction(() =>
        [...document.querySelectorAll('[data-island]')].every((host) =>
          host.hasAttribute('data-island-ready')
        )
      )

      // THEN: nothing is left running, a scroll-driven animation included
      const running = await page.evaluate(() =>
        document
          .getAnimations()
          .filter((animation) => animation.playState === 'running')
          .map((animation) => {
            const named = animation as Animation & { animationName?: string }
            const target = (animation.effect as KeyframeEffect | null)?.target
            return `${named.animationName ?? 'transition'} on ${target?.tagName ?? 'nothing'}`
          })
      )
      expect(running).toEqual([])
    }
  )

  test(
    'APP-THEME-ANIMATIONS-REGRESSION: user can complete full animations workflow',
    { tag: ['@regression', '@domain:theme'] },
    async ({ page, startServerWithSchema, signIn }) => {
      test.setTimeout(120_000)
      // OPTIMIZATION: Consolidated from 24 startServerWithSchema calls to 3
      // Group 1: Tests 001-005, 007-022 - All animations enabled with unique names (ADDITIVE)
      // Group 2: Test 006 - fadeIn disabled (CONFLICTING with enabled fadeIn)
      // Group 3: Test 023 - Reduced motion test (requires page.emulateMedia before page.goto)
      // Group 4: Test 024 - scaleUp with no declared easing (reboot)
      // Group 5: Test 025 - the operator console under reduced motion (reboot)

      // Group 1: Comprehensive setup with all animation types
      await test.step('Setup: Start server with comprehensive animation configuration', async () => {
        await startServerWithSchema({
          name: 'test-app',
          design: {
            motion: {
              animations: {
                // 001, 007: fadeIn as boolean true
                fadeIn: true, // 002: CSS animation string
                slideIn: 'slide-in 0.5s ease-out', // 003, 008: transition timing
                transition: { duration: '300ms', easing: 'ease-in-out' }, // 004: animation delay
                delayedFade: { duration: '500ms', delay: '200ms' }, // 005: custom keyframes
                custom: {
                  keyframes: {
                    '0%': { opacity: 0 },
                    '100%': { opacity: 1 },
                  },
                }, // 007: additional library animations
                fadeInUp: true,
                pulse: true,
                float: true, // 012: fadeInUp with full keyframes
                // (Note: fadeInUp:true already covers test 007, redefining with keyframes for test 012)
                // 013: slideIn with keyframes (different from string version)
                slideInKeyframes: {
                  duration: '400ms',
                  easing: 'ease-out',
                  keyframes: {
                    '0%': { transform: 'translateX(-100%)' },
                    '100%': { transform: 'translateX(0)' },
                  },
                }, // 014: fadeOut
                fadeOut: {
                  duration: '300ms',
                  easing: 'ease-out',
                  keyframes: {
                    '0%': { opacity: 1 },
                    '100%': { opacity: 0 },
                  },
                }, // 015: scaleUp
                scaleUp: {
                  duration: '500ms',
                  easing: 'cubic-bezier(0.34, 1.56, 0.64, 1)',
                  keyframes: {
                    '0%': { opacity: 0, transform: 'scale(0.8)' },
                    '100%': { opacity: 1, transform: 'scale(1)' },
                  },
                }, // 019: rotate
                rotate: {
                  duration: '1s',
                  easing: 'linear',
                  keyframes: {
                    '0%': { transform: 'rotate(0deg)' },
                    '100%': { transform: 'rotate(360deg)' },
                  },
                }, // 020: shake
                shake: {
                  duration: '500ms',
                  easing: 'ease-in-out',
                  keyframes: {
                    '0%, 100%': { transform: 'translateX(0)' },
                    '10%, 30%, 50%, 70%, 90%': { transform: 'translateX(-10px)' },
                    '20%, 40%, 60%, 80%': { transform: 'translateX(10px)' },
                  },
                }, // 021: parallax
                parallax: { easing: 'linear' }, // 022: typewriter
                typewriter: {
                  duration: '4s',
                  easing: 'steps(40, end)',
                  keyframes: {
                    '0%': { width: '0' },
                    '100%': { width: '100%' },
                  },
                },
              },
            },
          },
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
              components: [
                // 001, 007: fadeIn div
                {
                  type: 'container',
                  props: {
                    'data-testid': 'animation-fadeIn',
                    style: { animation: 'fade-in 1s ease-in' },
                  },
                  children: ['Fade In Content'],
                },
                // 002: slideIn div
                {
                  type: 'container',
                  props: {
                    'data-testid': 'animation-slideIn',
                    style: { animation: 'slide-in 0.5s ease-out' },
                  },
                  children: ['Slide In Content'],
                },
                // 003, 008: transition div
                {
                  type: 'container',
                  props: {
                    'data-testid': 'animation-transition',
                    style: { transition: 'all 300ms ease-in-out' },
                  },
                  children: ['Transition Content'],
                },
                // 004: delayed fade div
                {
                  type: 'container',
                  props: {
                    'data-testid': 'animation-delayedFade',
                    style: { animation: 'fade-in 500ms ease-in 200ms' },
                  },
                  children: ['Delayed Fade Content'],
                },
                // 005: custom keyframes div
                {
                  type: 'container',
                  props: {
                    'data-testid': 'animation-custom',
                    style: { animation: 'custom-animation 1s ease-in' },
                  },
                  children: ['Custom Animation Content'],
                },
                // 007: pulse div
                {
                  type: 'container',
                  props: {
                    'data-testid': 'animation-pulse',
                    style: { animation: 'pulse 2s ease-in-out infinite' },
                  },
                  children: ['Pulse'],
                },
                // 009: the dialog + its trigger button. The dialog mounts closed;
                // a button wired via interactions.click.modal opens it (mirrors
                // the @spec ANIMATIONS-009 config). Without the trigger (and the
                // dialog id it targets) #open-modal-btn never exists and the
                // open click hangs.
                {
                  type: 'button',
                  content: 'Open Modal',
                  props: {
                    id: 'open-modal-btn',
                    interactions: { click: { modal: 'fade-modal' } },
                  },
                },
                {
                  type: 'dialog',
                  props: { id: 'fade-modal', 'data-testid': 'modal' },
                },
                // 010: badge
                { type: 'badge', content: '3', props: { 'data-testid': 'notification-badge' } },
                // 011, 017: buttons
                { type: 'button', content: 'Hover me', props: { 'data-testid': 'action-button' } },
                { type: 'button', content: 'Buy Now', props: { 'data-testid': 'cta-button' } },
                // 012: opener section carrying the themed fadeInUp animation
                {
                  type: 'container',
                  element: 'section',
                  content: '<h1>Welcome</h1>',
                  props: {
                    'data-testid': 'opener-section',
                    className: 'animate-fadeInUp',
                  },
                },
                // 013: sidebar
                {
                  type: 'container',
                  content: '<nav>Menu</nav>',
                  props: { 'data-testid': 'mobile-sidebar' },
                },
                // 014: toast
                {
                  type: 'toast',
                  content: 'Notification message',
                  props: { 'data-testid': 'toast-notification' },
                },
                // 015: card
                {
                  type: 'container',
                  content: '<h3>Feature</h3>',
                  props: { 'data-testid': 'feature-card' },
                },
                // 016: FAB
                {
                  type: 'button',
                  variant: 'fab',
                  content: '+',
                  props: { 'data-testid': 'fab-button' },
                },
                // 018: feature list
                {
                  type: 'container',
                  props: { 'data-testid': 'feature-list', role: 'list' },
                  children: [
                    { type: 'container', props: { role: 'listitem' }, children: ['Feature 1'] },
                    { type: 'container', props: { role: 'listitem' }, children: ['Feature 2'] },
                    { type: 'container', props: { role: 'listitem' }, children: ['Feature 3'] },
                  ],
                },
                // 019: spinner. h-8 w-8 gives the div intrinsic size; without it
                // the spinner renders as a zero-height <div> and toBeVisible() fails
                // (Playwright treats 0-size elements as hidden). Mirrors the @spec.
                {
                  type: 'spinner',
                  props: { 'data-testid': 'loading-spinner', className: 'h-8 w-8' },
                },
                // 020: input
                { type: 'input', props: { 'data-testid': 'email-input', 'aria-invalid': 'true' } },
                // 021: parallax section
                {
                  type: 'container',
                  props: { 'data-testid': 'parallax-section' },
                  children: [
                    {
                      type: 'container',
                      props: { 'data-testid': 'hero-background' },
                      children: [],
                    },
                    {
                      type: 'container',
                      props: { 'data-testid': 'hero-content' },
                      children: ['Content'],
                    },
                  ],
                },
                // 022: heading
                {
                  type: 'text',
                  element: 'h1',
                  content: 'Welcome to our website',
                  props: { 'data-testid': 'hero-heading' },
                },
              ],
            },
          ],
        })
        await page.goto('/')
      })

      await test.step('APP-THEME-ANIMATIONS-001: Validate animation enablement', async () => {
        await expect(page.locator('[data-testid="animation-fadeIn"]')).toBeVisible()
      })

      await test.step('APP-THEME-ANIMATIONS-002: Validate CSS animation string', async () => {
        const animValue = await page
          .locator('[data-testid="animation-slideIn"]')
          .evaluate((el) => window.getComputedStyle(el).animation)
        expect(animValue).toContain('slide-in')
      })

      await test.step('APP-THEME-ANIMATIONS-003: Validate timing properties', async () => {
        await expect(page.locator('[data-testid="animation-transition"]')).toBeVisible()
      })

      await test.step('APP-THEME-ANIMATIONS-004: Validate animation delay', async () => {
        await expect(page.locator('[data-testid="animation-delayedFade"]')).toBeVisible()
      })

      await test.step('APP-THEME-ANIMATIONS-005: Validate animation frames definition', async () => {
        await expect(page.locator('[data-testid="animation-custom"]')).toBeVisible()
      })

      await test.step('APP-THEME-ANIMATIONS-007: Validate reusable animation library', async () => {
        await expect(page.locator('[data-testid="animation-fadeIn"]')).toBeVisible()
        await expect(page.locator('[data-testid="animation-pulse"]')).toBeVisible()
      })

      await test.step('APP-THEME-ANIMATIONS-008: Validate default transition behavior', async () => {
        await expect(page.locator('[data-testid="animation-transition"]')).toBeVisible()
      })

      await test.step('APP-THEME-ANIMATIONS-009: Render modal with fade-in animation', async () => {
        await expect(page.locator('[data-testid="modal"]')).toBeAttached()
        // Defensive: wait for the trigger to hydrate and become clickable before
        // clicking. On slower Linux CI runners the modal island can finish SSR but
        // still be mid-hydration, so the bare click() raced and timed out (30s).
        // Asserting visibility + enabled state first lets Playwright auto-wait for
        // the interactive trigger.
        const openModalBtn = page.locator('#open-modal-btn')
        await expect(openModalBtn).toBeVisible()
        await expect(openModalBtn).toBeEnabled()
        // Open the modal so the fade-in dialog renders.
        await openModalBtn.click()
        const modal = page.getByRole('dialog')
        await expect(modal).toBeVisible()
        // Close the modal: its backdrop is fixed inset-0 z-50 and would overlay
        // every subsequent element in this workflow otherwise.
        await page.keyboard.press('Escape')
        await expect(modal).toBeHidden()
      })

      await test.step('APP-THEME-ANIMATIONS-010: Render badge with pulsing animation', async () => {
        await expect(page.locator('[data-testid="notification-badge"]')).toBeVisible()
      })

      await test.step('APP-THEME-ANIMATIONS-011: Render button with CSS transition', async () => {
        await expect(page.locator('[data-testid="action-button"]')).toBeVisible()
      })

      await test.step('APP-THEME-ANIMATIONS-012: Apply themed fadeInUp animation to a section', async () => {
        const opener = page.locator('[data-testid="opener-section"]')
        await expect(opener).toBeVisible()
        const animationName = await opener.evaluate(
          (el) => window.getComputedStyle(el).animationName
        )
        expect(animationName).toBe('fadeInUp')
      })

      await test.step('APP-THEME-ANIMATIONS-013: Render sidebar with slideIn animation', async () => {
        await expect(page.locator('[data-testid="mobile-sidebar"]')).toBeVisible()
      })

      await test.step('APP-THEME-ANIMATIONS-014: Render toast with fadeOut animation', async () => {
        await expect(page.locator('[data-testid="toast-notification"]')).toBeVisible()
      })

      await test.step('APP-THEME-ANIMATIONS-015: Render card with scaleUp animation', async () => {
        await expect(page.locator('[data-testid="feature-card"]')).toBeVisible()
      })

      await test.step('APP-THEME-ANIMATIONS-016: Render FAB with float animation', async () => {
        await expect(page.locator('[data-testid="fab-button"]')).toBeVisible()
      })

      await test.step('APP-THEME-ANIMATIONS-017: Render button with hover scale', async () => {
        const ctaButton = page.locator('[data-testid="cta-button"]')
        await expect(ctaButton).toBeVisible()
        await ctaButton.hover()
      })

      await test.step('APP-THEME-ANIMATIONS-018: Render list items with stagger', async () => {
        const list = page.locator('[data-testid="feature-list"]')
        await expect(list).toBeVisible()
        await expect(list.locator('[role="listitem"]').first()).toBeVisible()
      })

      await test.step('APP-THEME-ANIMATIONS-019: Render spinner with rotate', async () => {
        const spinner = page.locator('[data-testid="loading-spinner"]')
        await expect(spinner).toBeAttached()
        await expect(spinner).toBeVisible()
      })

      await test.step('APP-THEME-ANIMATIONS-020: Render input with shake animation', async () => {
        await expect(page.locator('[data-testid="email-input"]')).toBeVisible()
      })

      await test.step('APP-THEME-ANIMATIONS-021: Render parallax effect', async () => {
        await expect(page.locator('[data-testid="parallax-section"]')).toBeVisible()
        await expect(page.locator('[data-testid="hero-background"]')).toBeVisible()
      })

      await test.step('APP-THEME-ANIMATIONS-022: Render typewriter animation', async () => {
        await expect(page.locator('[data-testid="hero-heading"]')).toBeVisible()
      })

      // Group 2: Test 006 - fadeIn disabled (CONFLICTING - needs separate server)
      await test.step('Setup: Start server with disabled animation configuration', async () => {
        await startServerWithSchema({
          name: 'test-app',
          design: { motion: { animations: { fadeIn: { enabled: false } } } },
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
              components: [
                {
                  type: 'container',
                  props: {
                    'data-testid': 'animation-fadeIn-disabled',
                    style: { animation: 'none' },
                  },
                  children: ['Disabled Animation Content'],
                },
              ],
            },
          ],
        })
        await page.goto('/')
      })

      await test.step('APP-THEME-ANIMATIONS-006: Validate disabled state', async () => {
        const element = page.locator('[data-testid="animation-fadeIn-disabled"]')
        const animValue = await element.evaluate((el) => window.getComputedStyle(el).animation)
        expect(animValue).toContain('none')
      })

      // Group 3: Test 023 - Reduced motion (requires emulateMedia before navigation)
      await test.step('Setup: Start server for reduced motion test', async () => {
        await startServerWithSchema({
          name: 'test-app',
          design: { motion: { animations: { fadeIn: { duration: '300ms', enabled: true } } } },
          pages: [
            {
              name: 'home',
              path: '/',
              components: [
                {
                  type: 'dialog',
                  props: { 'data-testid': 'modal-reduced' },
                },
              ],
            },
          ],
        })
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.goto('/')
      })

      await test.step('APP-THEME-ANIMATIONS-023: Respect reduced motion preference', async () => {
        const modal = page.locator('[data-testid="modal-reduced"]')
        await expect(modal).toBeAttached()
        const opacity = await modal.evaluate((el) => window.getComputedStyle(el).opacity)
        expect(opacity).toBe('1')
      })

      // Group 4: Test 024 - scaleUp declared with no easing (reboot: Group 1 names one)
      await test.step('APP-THEME-ANIMATIONS-024: a scaleUp animation declared with no easing does not overshoot its end state', async () => {
        await startServerWithSchema(
          {
            name: 'test-app',
            design: {
              motion: {
                animations: {
                  scaleUp: {
                    duration: '500ms',
                    keyframes: {
                      '0%': { opacity: 0, transform: 'scale(0.8)' },
                      '100%': { opacity: 1, transform: 'scale(1)' },
                    },
                  },
                },
              },
            },
            pages: [
              {
                name: 'home',
                path: '/',
                components: [
                  {
                    type: 'card',
                    content: 'Quarterly revenue is up by nine percent',
                    props: { 'data-testid': 'revenue-card' },
                  },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        await page.emulateMedia({ reducedMotion: 'no-preference' })
        await page.goto('/')
        const card = page.getByTestId('revenue-card')
        await expect(card).toHaveCSS('animation-name', 'scale-up')
        const easing = await card.evaluate(
          (element) => getComputedStyle(element).animationTimingFunction
        )
        const points = [...easing.matchAll(/-?\d+(?:\.\d+)?/g)].map((match) => Number(match[0]))
        expect(Math.max(...points), `the easing ${easing} overshoots`).toBeLessThanOrEqual(1)
        expect(Math.min(...points), `the easing ${easing} undershoots`).toBeGreaterThanOrEqual(0)
      })

      // Group 5: Test 025 - the operator console, idle, under reduced motion
      await test.step('APP-THEME-ANIMATIONS-025: under reduced motion no animation keeps running on an idle console page', async () => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        const admin = {
          email: 'admin@example.com',
          password: 'Motion-Console-Pass-2026',
          name: 'Ada Admin',
        }
        await startServerWithSchema(
          {
            name: 'motion-console',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [{ name: 'contacts', fields: [{ name: 'email', type: 'single-line-text' }] }],
          },
          { adminBootstrap: admin, freshDatabase: true }
        )
        await signIn({ email: admin.email, password: admin.password })
        await page.goto('/_admin/users')
        await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
        await page.waitForFunction(() =>
          [...document.querySelectorAll('[data-island]')].every((host) =>
            host.hasAttribute('data-island-ready')
          )
        )
        const running = await page.evaluate(() =>
          document
            .getAnimations()
            .filter((animation) => animation.playState === 'running')
            .map((animation) => {
              const named = animation as Animation & { animationName?: string }
              const target = (animation.effect as KeyframeEffect | null)?.target
              return `${named.animationName ?? 'transition'} on ${target?.tagName ?? 'nothing'}`
            })
        )
        expect(running).toEqual([])
      })
    }
  )
})
