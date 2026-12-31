/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Component Props
 *
 * Source: src/domain/models/app/component/common.ts
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion - Exhaustive acceptance criteria
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 */

test.describe('US-PAGES-PAGE-COMPONENTS-003: Component Properties', () => {
  // ============================================================================
  // SPECIFICATION TESTS (@spec)
  // One test per spec in schema - defines EXHAUSTIVE acceptance criteria
  // ============================================================================

  test(
    'APP-COMPONENTS-PROPS-001: should validate any valid JavaScript property name at build time',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: props as dynamic object
      await startServerWithSchema({
        name: 'test-app',
        components: [
          {
            name: 'props-component',
            type: 'container',
            props: {
              className: 'text-blue',
              id: 'main',
              ariaLabel: 'Main content',
              dataTestId: 'component-1',
            },
          },
        ],
        pages: [
          { name: 'Home', path: '/', components: [{ component: 'props-component', vars: {} }] },
        ],
      })

      // WHEN: props uses patternProperties for flexible property names
      await page.goto('/')

      // THEN: it should validate any valid JavaScript property name at build time
      const component = page.locator('[data-testid="component-props-component"]')
      await expect(component).toHaveClass(/text-blue/)
      await expect(component).toHaveAttribute('id', 'main')
      await expect(component).toHaveAttribute('aria-label', 'Main content')
    }
  )

  test(
    'APP-COMPONENTS-PROPS-002: should render as HTML attributes following camelCase convention',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: property names in camelCase
      await startServerWithSchema({
        name: 'test-app',
        components: [
          {
            name: 'custom-button',
            type: 'button',
            props: { className: 'btn-primary', ariaLabel: 'Click me', dataTestId: 'submit-btn' },
          },
        ],
        pages: [
          { name: 'Home', path: '/', components: [{ component: 'custom-button', vars: {} }] },
        ],
      })

      // WHEN: property names match ^[a-zA-Z][a-zA-Z0-9]*$ pattern
      await page.goto('/')

      // THEN: it should render as HTML attributes following camelCase convention
      const button = page.locator('[data-testid="component-custom-button"]')
      await expect(button).toHaveClass(/btn-primary/)
      await expect(button).toHaveAttribute('aria-label', 'Click me')
      await expect(button).toHaveAttribute('data-test-id', 'submit-btn')
    }
  )

  test(
    'APP-COMPONENTS-PROPS-003: should render string value with variable substitution',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: property value as string
      await startServerWithSchema({
        name: 'test-app',
        components: [
          {
            name: 'styled-div',
            type: 'container',
            props: { className: 'text-$color', id: '$elementId', title: '$tooltipText' },
          },
        ],
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                component: 'styled-div',
                vars: { color: 'blue', elementId: 'main-content', tooltipText: 'Hover for info' },
              },
            ],
          },
        ],
      })

      // WHEN: value is string (may contain $variable)
      await page.goto('/')

      // THEN: it should render string value with variable substitution
      const div = page.locator('[data-testid="component-styled-div"]')
      await expect(div).toHaveClass(/text-blue/)
      await expect(div).toHaveAttribute('id', 'main-content')
      await expect(div).toHaveAttribute('title', 'Hover for info')
    }
  )

  test(
    'APP-COMPONENTS-PROPS-004: should render numeric value as HTML attribute',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: property value as number
      await startServerWithSchema({
        name: 'test-app',
        components: [
          {
            name: 'grid-layout',
            type: 'container',
            props: { columns: 3, gap: 4, maxWidth: 1200 },
          },
        ],
        pages: [{ name: 'Home', path: '/', components: [{ component: 'grid-layout', vars: {} }] }],
      })

      // WHEN: value is number like 4, 12, 300
      await page.goto('/')

      // THEN: it should render numeric value as HTML attribute
      const grid = page.locator('[data-testid="component-grid-layout"]')
      await expect(grid).toHaveAttribute('data-columns', '3')
      await expect(grid).toHaveAttribute('data-gap', '4')
      await expect(grid).toHaveAttribute('data-max-width', '1200')
    }
  )

  test(
    'APP-COMPONENTS-PROPS-005: should render boolean as HTML boolean attribute',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: property value as boolean
      await startServerWithSchema({
        name: 'test-app',
        components: [
          {
            name: 'form-input',
            type: 'input',
            props: { disabled: true, required: true, hidden: false },
          },
        ],
        pages: [{ name: 'Home', path: '/', components: [{ component: 'form-input', vars: {} }] }],
      })

      // WHEN: value is true or false
      await page.goto('/')

      // THEN: it should render boolean as HTML boolean attribute
      const input = page.locator('[data-testid="component-form-input"]')
      await expect(input).toHaveAttribute('disabled', '')
      await expect(input).toHaveAttribute('required', '')
      await expect(input).not.toHaveAttribute('hidden')
    }
  )

  test(
    'APP-COMPONENTS-PROPS-006: should render object as JSON data attribute',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: property value as object
      await startServerWithSchema({
        name: 'test-app',
        components: [
          {
            name: 'chart-widget',
            type: 'container',
            props: {
              chartConfig: {
                type: 'bar',
                data: [10, 20, 30],
                colors: { primary: 'blue', secondary: 'green' },
              },
            },
          },
        ],
        pages: [{ name: 'Home', path: '/', components: [{ component: 'chart-widget', vars: {} }] }],
      })

      // WHEN: value is nested object
      await page.goto('/')

      // THEN: it should render object as JSON data attribute
      const widget = page.locator('[data-testid="component-chart-widget"]')
      await expect(widget).toHaveAttribute('data-chart-config')
      const configAttr = await widget.getAttribute('data-chart-config')
      const config = JSON.parse(configAttr!)
      // THEN: assertion
      expect(config.type).toBe('bar')
      expect(config.data).toEqual([10, 20, 30])
    }
  )

  test(
    'APP-COMPONENTS-PROPS-007: should render array as JSON data attribute',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: property value as array
      await startServerWithSchema({
        name: 'test-app',
        components: [
          {
            name: 'tag-list',
            type: 'container',
            props: { tags: ['react', 'typescript', 'tailwind'] },
          },
        ],
        pages: [{ name: 'Home', path: '/', components: [{ component: 'tag-list', vars: {} }] }],
      })

      // WHEN: value is array of items
      await page.goto('/')

      // THEN: it should render array as JSON data attribute
      const list = page.locator('[data-testid="component-tag-list"]')
      await expect(list).toHaveAttribute('data-tags')
      const tagsAttr = await list.getAttribute('data-tags')
      const tags = JSON.parse(tagsAttr!)
      // THEN: assertion
      expect(tags).toEqual(['react', 'typescript', 'tailwind'])
    }
  )

  test(
    'APP-COMPONENTS-PROPS-008: should render with all variables substituted in className',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: className with multiple variables
      await startServerWithSchema({
        name: 'test-app',
        components: [
          {
            name: 'multi-var-box',
            type: 'container',
            props: { className: 'text-$color bg-$bgColor border-$borderColor' },
          },
        ],
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                component: 'multi-var-box',
                vars: { color: 'blue', bgColor: 'gray-100', borderColor: 'gray-300' },
              },
            ],
          },
        ],
      })

      // WHEN: className is 'text-$color bg-$bgColor'
      await page.goto('/')

      // THEN: it should render with all variables substituted in className
      const box = page.locator('[data-testid="component-multi-var-box"]')
      await expect(box).toHaveClass(/text-blue/)
      await expect(box).toHaveClass(/bg-gray-100/)
      await expect(box).toHaveClass(/border-gray-300/)
    }
  )

  test(
    'APP-COMPONENTS-PROPS-009: should render combined static and dynamic className parts',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: props mixing variables and literals
      await startServerWithSchema({
        name: 'test-app',
        components: [
          {
            name: 'container',
            type: 'container',
            props: { className: 'container mx-auto max-w-$width px-$padding' },
          },
        ],
        pages: [
          {
            name: 'Home',
            path: '/',
            components: [{ component: 'container', vars: { width: '7xl', padding: '4' } }],
          },
        ],
      })

      // WHEN: maxWidth is 'max-w-$width' (Tailwind utility with variable)
      await page.goto('/')

      // THEN: it should render combined static and dynamic className parts
      const container = page.locator('[data-testid="component-container"]')
      await expect(container).toHaveClass(/container/)
      await expect(container).toHaveClass(/mx-auto/)
      await expect(container).toHaveClass(/max-w-7xl/)
      await expect(container).toHaveClass(/px-4/)
    }
  )

  test(
    'APP-COMPONENTS-PROPS-010: should render complete component with all configuration applied',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: props for component configuration
      await startServerWithSchema({
        name: 'test-app',
        components: [
          {
            name: 'action-button',
            type: 'button',
            props: {
              className: 'btn btn-$variant',
              disabled: '$isDisabled',
              ariaLabel: '$label',
              dataAction: '$action',
            },
            content: '$buttonText',
          },
        ],
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                component: 'action-button',
                vars: {
                  variant: 'primary',
                  isDisabled: false,
                  label: 'Submit form',
                  action: 'submit',
                  buttonText: 'Submit',
                },
              },
            ],
          },
        ],
      })

      // WHEN: props define component appearance and behavior
      await page.goto('/')

      // THEN: it should render complete component with all configuration applied
      const button = page.locator('[data-testid="component-action-button"]')
      await expect(button).toHaveClass(/btn-primary/)
      await expect(button).toHaveAttribute('aria-label', 'Submit form')
      await expect(button).toHaveAttribute('data-action', 'submit')
      await expect(button).toHaveText('Submit')
    }
  )

  test(
    'APP-COMPONENTS-PROPS-011: should resolve translation tokens in component props during rendering',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: component props containing translation tokens ($t:)
      await startServerWithSchema({
        name: 'test-app',
        languages: {
          default: 'en',
          supported: [
            { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
            { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
          ],
          translations: {
            en: {
              'close.label': 'Close',
              'save.tooltip': 'Save changes',
            },
            fr: {
              'close.label': 'Fermer',
              'save.tooltip': 'Enregistrer les modifications',
            },
          },
        },
        components: [
          {
            name: 'action-button',
            type: 'button',
            props: {
              'aria-label': '$t:close.label',
              title: '$t:save.tooltip',
              className: 'btn btn-$variant',
            },
            children: ['×'],
          },
        ],
        pages: [
          {
            name: 'form',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
            components: [
              {
                component: 'action-button',
                vars: {
                  variant: 'primary',
                },
              },
            ],
          },
        ],
      })

      // WHEN: component is rendered with $t: references in props values
      await page.goto('/')

      // THEN: translation tokens should be resolved to actual translated text during rendering
      const html = await page.content()
      expect(html).not.toContain('$t:')
      expect(html).toContain('aria-label="Close"')
      expect(html).toContain('title="Save changes"')

      const button = page.locator('[data-testid="component-action-button"]')
      // THEN: assertion
      await expect(button).toHaveAttribute('aria-label', 'Close')
      await expect(button).toHaveAttribute('title', 'Save changes')
      await expect(button).toHaveClass(/btn-primary/)
    }
  )

  test(
    'APP-COMPONENTS-PROPS-012: should resolve translation tokens in component children during rendering',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: component children containing translation tokens ($t:)
      await startServerWithSchema({
        name: 'test-app',
        languages: {
          default: 'en',
          supported: [{ code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' }],
          translations: {
            en: {
              'menu.home': 'Home',
              'menu.products': 'Products',
              'menu.contact': 'Contact',
            },
          },
        },
        components: [
          {
            name: 'nav-menu',
            type: 'container',
            children: [
              {
                type: 'link',
                children: ['$t:menu.home'],
              },
              {
                type: 'link',
                children: ['$t:menu.products'],
              },
              {
                type: 'link',
                children: ['$t:menu.contact'],
              },
            ],
          },
        ],
        pages: [
          {
            name: 'main',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
            components: [
              {
                component: 'nav-menu',
              },
            ],
          },
        ],
      })

      // WHEN: component is rendered with $t: references in children arrays
      await page.goto('/')

      // THEN: translation tokens in children should be resolved to translated text
      const html = await page.content()
      expect(html).not.toContain('$t:')

      const nav = page.locator('[data-testid="component-nav-menu"]')
      // THEN: assertion
      await expect(nav.locator('a').nth(0)).toHaveText('Home')
      await expect(nav.locator('a').nth(1)).toHaveText('Products')
      await expect(nav.locator('a').nth(2)).toHaveText('Contact')
    }
  )

  test(
    'APP-COMPONENTS-PROPS-013: should resolve translation tokens in component content during rendering',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: component content containing translation tokens ($t:)
      await startServerWithSchema({
        name: 'test-app',
        languages: {
          default: 'en',
          supported: [{ code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' }],
          translations: {
            en: {
              'hero.tagline': 'Build your next great app',
              'footer.copyright': '© 2025 All rights reserved',
            },
          },
        },
        components: [
          {
            name: 'hero-heading',
            type: 'text',
            content: '$t:hero.tagline',
          },
          {
            name: 'footer-text',
            type: 'container',
            content: '$t:footer.copyright',
          },
        ],
        pages: [
          {
            name: 'landing',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
            components: [
              {
                component: 'hero-heading',
              },
              {
                component: 'footer-text',
              },
            ],
          },
        ],
      })

      // WHEN: component is rendered with $t: reference in content property
      await page.goto('/')

      // THEN: translation token in content should be resolved to translated text
      const html = await page.content()
      expect(html).not.toContain('$t:')

      // THEN: assertion
      await expect(page.locator('[data-testid="component-hero-heading"]')).toHaveText(
        'Build your next great app'
      )
      // THEN: assertion
      await expect(page.locator('[data-testid="component-footer-text"]')).toHaveText(
        '© 2025 All rights reserved'
      )
    }
  )

  test(
    'APP-COMPONENTS-PROPS-014: should work with both translation tokens ($t:) and variable references ($variable)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: component with both translation tokens ($t:) and variable references ($variable)
      await startServerWithSchema({
        name: 'test-app',
        languages: {
          default: 'en',
          supported: [{ code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' }],
          translations: {
            en: {
              'card.title': 'Product',
              'card.price': 'Price:',
              'card.action': 'Add to Cart',
            },
          },
        },
        components: [
          {
            name: 'product-card',
            type: 'container',
            props: {
              className: 'card card-$variant',
              'data-product-id': '$productId',
            },
            children: [
              {
                type: 'text',
                element: 'h3',
                content: '$t:card.title',
              },
              {
                type: 'text',
                element: 'p',
                content: '$t:card.price',
              },
              {
                type: 'text',
                element: 'span',
                content: '$price',
              },
              {
                type: 'button',
                props: {
                  'aria-label': '$t:card.action',
                },
                children: ['$t:card.action'],
              },
            ],
          },
        ],
        pages: [
          {
            name: 'shop',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
            components: [
              {
                component: 'product-card',
                vars: {
                  variant: 'primary',
                  productId: '12345',
                  price: '$99.99',
                },
              },
            ],
          },
        ],
      })

      // WHEN: component uses $t: for translations AND $variable for dynamic data
      await page.goto('/')

      // THEN: both patterns should work together: translations resolved first, then variables substituted
      const html = await page.content()
      expect(html).not.toContain('$t:')
      expect(html).not.toMatch(/\$(?!99\.99)[a-zA-Z]/) // No unresolved variables except $99.99

      const card = page.locator('[data-testid="component-product-card"]')
      // THEN: assertion
      await expect(card).toHaveClass(/card-primary/)
      await expect(card).toHaveAttribute('data-product-id', '12345')
      await expect(card.locator('h3')).toHaveText('Product')
      await expect(card.locator('p')).toHaveText('Price:')
      await expect(card.locator('span')).toHaveText('$99.99')
      await expect(card.locator('button')).toHaveText('Add to Cart')
      await expect(card.locator('button')).toHaveAttribute('aria-label', 'Add to Cart')
    }
  )

  test(
    'APP-COMPONENTS-PROPS-015: a container drawn as `ul` or `ol` holding `li` containers renders an HTML list whose items hold their own content',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a footer page with a strip of two links written as a bulleted
      // list, and the three setup steps written as a numbered one
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                type: 'container',
                element: 'ul',
                props: { 'data-testid': 'footer-links' },
                children: [
                  {
                    type: 'container',
                    element: 'li',
                    children: [{ type: 'link', props: { href: '/pricing' }, content: 'Pricing' }],
                  },
                  {
                    type: 'container',
                    element: 'li',
                    children: [{ type: 'link', props: { href: '/contact' }, content: 'Contact' }],
                  },
                ],
              },
              {
                type: 'container',
                element: 'ol',
                props: { 'data-testid': 'setup-steps' },
                children: [
                  { type: 'container', element: 'li', children: ['Download the binary'] },
                  { type: 'container', element: 'li', children: ['Write app.yaml'] },
                  { type: 'container', element: 'li', children: ['Run sovrium start'] },
                ],
              },
            ],
          },
        ],
      })

      // WHEN: a visitor opens the page
      await page.goto('/')

      // THEN: the links are a `ul` whose direct children are two `li`, each
      // holding its link
      const links = page.locator('ul[data-testid="footer-links"]')
      await expect(links).toHaveCount(1)
      await expect(links.locator(':scope > li')).toHaveCount(2)
      await expect(links.locator(':scope > li').nth(0).getByRole('link')).toHaveAttribute(
        'href',
        '/pricing'
      )
      await expect(links.locator(':scope > li').nth(1).getByRole('link')).toHaveText('Contact')

      // AND: the steps are an `ol` of three `li`, in order
      const steps = page.locator('ol[data-testid="setup-steps"]')
      await expect(steps.locator(':scope > li')).toHaveText([
        'Download the binary',
        'Write app.yaml',
        'Run sovrium start',
      ])

      // AND: a screen reader is told two lists, of two and three items
      await expect(page.getByRole('list')).toHaveCount(2)
      await expect(page.getByRole('list').nth(0).getByRole('listitem')).toHaveCount(2)
      await expect(page.getByRole('list').nth(1).getByRole('listitem')).toHaveCount(3)
    }
  )

  test(
    'APP-COMPONENTS-PROPS-016: an `li` container that is not a direct child of a `ul` or `ol` container is refused at boot, naming its path',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page whose item sits in a `nav`, or loose at the top of the page
      const pageWith = (components: readonly unknown[]) =>
        ({
          name: 'test-app',
          pages: [{ name: 'home', path: '/', components }],
        }) as unknown as Parameters<typeof startServerWithSchema>[0]
      const strayItem = {
        type: 'container',
        element: 'li',
        children: [{ type: 'link', props: { href: '/pricing' }, content: 'Pricing' }],
      }

      // WHEN: it boots with the item inside a `nav`
      // THEN: it is refused, naming `li` and the item's path
      await expect(
        startServerWithSchema(
          pageWith([
            { type: 'text', element: 'h1', content: 'Plans' },
            { type: 'container', element: 'nav', children: [strayItem] },
          ])
        )
      ).rejects.toThrow(/^(?=[\s\S]*\bli\b)(?=[\s\S]*components\W*1\W*children\W*0)/)

      // AND: an item loose at the top of the page is refused the same way
      await expect(startServerWithSchema(pageWith([strayItem]))).rejects.toThrow(
        /^(?=[\s\S]*\bli\b)(?=[\s\S]*components\W*0)/
      )

      // AND: the same item inside a `ul` boots and draws (positive control)
      await startServerWithSchema(
        pageWith([{ type: 'container', element: 'ul', children: [strayItem] }])
      )
      await page.goto('/')
      await expect(page.locator('ul > li').getByRole('link', { name: 'Pricing' })).toBeVisible()
    }
  )

  test(
    'APP-COMPONENTS-PROPS-017: a `ul` or `ol` container with a direct child that is not an `li` container is refused at boot, naming its path',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a list whose second entry is a bare link, and a numbered list
      // whose first entry is a `div` container
      const listOf = (element: 'ul' | 'ol', children: readonly unknown[]) =>
        ({
          name: 'test-app',
          pages: [
            { name: 'home', path: '/', components: [{ type: 'container', element, children }] },
          ],
        }) as unknown as Parameters<typeof startServerWithSchema>[0]
      const item = {
        type: 'container',
        element: 'li',
        children: [{ type: 'link', props: { href: '/pricing' }, content: 'Pricing' }],
      }

      // WHEN / THEN: the `ul` holding a bare link is refused, naming the link's path
      await expect(
        startServerWithSchema(
          listOf('ul', [item, { type: 'link', props: { href: '/contact' }, content: 'Contact' }])
        )
      ).rejects.toThrow(/^(?=[\s\S]*\bli\b)(?=[\s\S]*components\W*0\W*children\W*1)/)

      // AND: the `ol` holding a `div` container is refused, naming the div's path
      await expect(
        startServerWithSchema(listOf('ol', [{ type: 'container', children: ['Step one'] }, item]))
      ).rejects.toThrow(/^(?=[\s\S]*\bli\b)(?=[\s\S]*components\W*0\W*children\W*0)/)

      // AND: a list of `li` containers alone boots (positive control)
      await startServerWithSchema(listOf('ul', [item, item]))
    }
  )

  test(
    'APP-COMPONENTS-PROPS-018: a `text` authored with empty content renders its element, empty, with every attribute it declares, whether or not it has an `id`',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: four empty slots a page script fills later: a span with and
      // without an `id`, a paragraph and a heading
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                type: 'text',
                element: 'span',
                content: '',
                props: { 'data-probe': 'span-noid', className: 'tabular-nums' },
              },
              {
                type: 'text',
                element: 'span',
                content: '',
                props: { 'data-probe': 'span-id', id: 'counter' },
              },
              { type: 'text', element: 'p', content: '', props: { 'data-probe': 'p-noid' } },
              { type: 'text', element: 'h2', content: '', props: { 'data-probe': 'h2-noid' } },
            ],
          },
        ],
      })

      // WHEN: the page is served
      await page.goto('/')

      // THEN: all four elements are in the page, empty, with their attributes
      for (const [probe, tag] of [
        ['span-noid', 'SPAN'],
        ['span-id', 'SPAN'],
        ['p-noid', 'P'],
        ['h2-noid', 'H2'],
      ] as const) {
        const node = page.locator(`[data-probe="${probe}"]`)
        await expect(node, probe).toHaveCount(1)
        expect(await node.evaluate((el) => el.tagName), probe).toBe(tag)
        await expect(node, probe).toHaveText('')
      }
      await expect(page.locator('[data-probe="span-noid"]')).toHaveClass(/tabular-nums/)
      await expect(page.locator('[data-probe="span-id"]')).toHaveAttribute('id', 'counter')
    }
  )

  test(
    'APP-COMPONENTS-PROPS-019: a `text` whose content is a reference resolving to nothing draws no element, unless it carries an `id`, a `role` or `aria-live`',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an app that declares no version, whose page prints
      // `$app.version` in four texts: one bare, one with an `id` a script
      // writes into, one status region and one live region — and an authored
      // heading beside them (the control that the page did render)
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              { type: 'text', element: 'h1', content: 'Release notes' },
              {
                type: 'text',
                element: 'p',
                content: '$app.version',
                props: { 'data-probe': 'bare' },
              },
              {
                type: 'text',
                element: 'p',
                content: '$app.version',
                props: { 'data-probe': 'with-id', id: 'release' },
              },
              {
                type: 'text',
                element: 'p',
                content: '$app.version',
                props: { 'data-probe': 'with-role', role: 'status' },
              },
              {
                type: 'text',
                element: 'p',
                content: '$app.version',
                props: { 'data-probe': 'with-live', 'aria-live': 'polite' },
              },
            ],
          },
        ],
      })

      // WHEN: the page is served
      await page.goto('/')
      await expect(page.getByRole('heading', { level: 1, name: 'Release notes' })).toBeVisible()

      // THEN: the bare text that resolved to nothing left no element behind
      await expect(page.locator('[data-probe="bare"]')).toHaveCount(0)

      // AND: the three that something can still fill are kept, empty
      for (const probe of ['with-id', 'with-role', 'with-live']) {
        await expect(page.locator(`[data-probe="${probe}"]`), probe).toHaveCount(1)
        await expect(page.locator(`[data-probe="${probe}"]`), probe).toHaveText('')
      }
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying components work together efficiently
  // Generated from 14 @spec tests - see individual @spec tests for exhaustive criteria
  // ============================================================================

  test(
    'APP-COMPONENTS-PROPS-REGRESSION: user can complete full props workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // ── Server 1: steps 001-010 (no languages, unique component names per path) ──
      await startServerWithSchema({
        name: 'test-app',
        components: [
          {
            name: 'props-component',
            type: 'container',
            props: {
              className: 'text-blue',
              id: 'main',
              ariaLabel: 'Main content',
              dataTestId: 'component-1',
            },
          },
          {
            name: 'custom-button',
            type: 'button',
            props: { className: 'btn-primary', ariaLabel: 'Click me', dataTestId: 'submit-btn' },
          },
          {
            name: 'styled-div',
            type: 'container',
            props: { className: 'text-$color', id: '$elementId', title: '$tooltipText' },
          },
          {
            name: 'grid-layout',
            type: 'container',
            props: { columns: 3, gap: 4, maxWidth: 1200 },
          },
          {
            name: 'form-input',
            type: 'input',
            props: { disabled: true, required: true, hidden: false },
          },
          {
            name: 'chart-widget',
            type: 'container',
            props: {
              chartConfig: {
                type: 'bar',
                data: [10, 20, 30],
                colors: { primary: 'blue', secondary: 'green' },
              },
            },
          },
          {
            name: 'tag-list',
            type: 'container',
            props: { tags: ['react', 'typescript', 'tailwind'] },
          },
          {
            name: 'multi-var-box',
            type: 'container',
            props: { className: 'text-$color bg-$bgColor border-$borderColor' },
          },
          {
            name: 'container',
            type: 'container',
            props: { className: 'container mx-auto max-w-$width px-$padding' },
          },
          {
            name: 'action-button',
            type: 'button',
            props: {
              className: 'btn btn-$variant',
              disabled: '$isDisabled',
              ariaLabel: '$label',
              dataAction: '$action',
            },
            content: '$buttonText',
          },
        ],
        pages: [
          {
            name: 'Home',
            path: '/',
            components: [{ component: 'props-component', vars: {} }],
          },
          {
            name: 'Test2',
            path: '/test2',
            components: [{ component: 'custom-button', vars: {} }],
          },
          {
            name: 'Test3',
            path: '/test3',
            components: [
              {
                component: 'styled-div',
                vars: { color: 'blue', elementId: 'main-content', tooltipText: 'Hover for info' },
              },
            ],
          },
          {
            name: 'Test4',
            path: '/test4',
            components: [{ component: 'grid-layout', vars: {} }],
          },
          {
            name: 'Test5',
            path: '/test5',
            components: [{ component: 'form-input', vars: {} }],
          },
          {
            name: 'Test6',
            path: '/test6',
            components: [{ component: 'chart-widget', vars: {} }],
          },
          {
            name: 'Test7',
            path: '/test7',
            components: [{ component: 'tag-list', vars: {} }],
          },
          {
            name: 'Test8',
            path: '/test8',
            components: [
              {
                component: 'multi-var-box',
                vars: { color: 'blue', bgColor: 'gray-100', borderColor: 'gray-300' },
              },
            ],
          },
          {
            name: 'Test9',
            path: '/test9',
            components: [{ component: 'container', vars: { width: '7xl', padding: '4' } }],
          },
          {
            name: 'Test10',
            path: '/test10',
            components: [
              {
                component: 'action-button',
                vars: {
                  variant: 'primary',
                  isDisabled: false,
                  label: 'Submit form',
                  action: 'submit',
                  buttonText: 'Submit',
                },
              },
            ],
          },
        ],
      })

      await test.step('APP-COMPONENTS-PROPS-001: Validates any valid JavaScript property name at build time', async () => {
        await page.goto('/')
        const component = page.locator('[data-testid="component-props-component"]')
        await expect(component).toHaveClass(/text-blue/)
        await expect(component).toHaveAttribute('id', 'main')
        await expect(component).toHaveAttribute('aria-label', 'Main content')
      })

      await test.step('APP-COMPONENTS-PROPS-002: Renders as HTML attributes following camelCase convention', async () => {
        await page.goto('/test2')
        const button = page.locator('[data-testid="component-custom-button"]')
        await expect(button).toHaveClass(/btn-primary/)
        await expect(button).toHaveAttribute('aria-label', 'Click me')
        await expect(button).toHaveAttribute('data-test-id', 'submit-btn')
      })

      await test.step('APP-COMPONENTS-PROPS-003: Renders string value with variable substitution', async () => {
        await page.goto('/test3')
        const div = page.locator('[data-testid="component-styled-div"]')
        await expect(div).toHaveClass(/text-blue/)
        await expect(div).toHaveAttribute('id', 'main-content')
        await expect(div).toHaveAttribute('title', 'Hover for info')
      })

      await test.step('APP-COMPONENTS-PROPS-004: Renders numeric value as HTML attribute', async () => {
        await page.goto('/test4')
        const grid = page.locator('[data-testid="component-grid-layout"]')
        await expect(grid).toHaveAttribute('data-columns', '3')
        await expect(grid).toHaveAttribute('data-gap', '4')
        await expect(grid).toHaveAttribute('data-max-width', '1200')
      })

      await test.step('APP-COMPONENTS-PROPS-005: Renders boolean as HTML boolean attribute', async () => {
        await page.goto('/test5')
        const input = page.locator('[data-testid="component-form-input"]')
        await expect(input).toHaveAttribute('disabled', '')
        await expect(input).toHaveAttribute('required', '')
        await expect(input).not.toHaveAttribute('hidden')
      })

      await test.step('APP-COMPONENTS-PROPS-006: Renders object as JSON data attribute', async () => {
        await page.goto('/test6')
        const widget = page.locator('[data-testid="component-chart-widget"]')
        await expect(widget).toHaveAttribute('data-chart-config')
        const configAttr = await widget.getAttribute('data-chart-config')
        const config = JSON.parse(configAttr!)
        expect(config.type).toBe('bar')
        expect(config.data).toEqual([10, 20, 30])
      })

      await test.step('APP-COMPONENTS-PROPS-007: Renders array as JSON data attribute', async () => {
        await page.goto('/test7')
        const list = page.locator('[data-testid="component-tag-list"]')
        await expect(list).toHaveAttribute('data-tags')
        const tagsAttr = await list.getAttribute('data-tags')
        const tags = JSON.parse(tagsAttr!)
        expect(tags).toEqual(['react', 'typescript', 'tailwind'])
      })

      await test.step('APP-COMPONENTS-PROPS-008: Renders with all variables substituted in className', async () => {
        await page.goto('/test8')
        const box = page.locator('[data-testid="component-multi-var-box"]')
        await expect(box).toHaveClass(/text-blue/)
        await expect(box).toHaveClass(/bg-gray-100/)
        await expect(box).toHaveClass(/border-gray-300/)
      })

      await test.step('APP-COMPONENTS-PROPS-009: Renders combined static and dynamic className parts', async () => {
        await page.goto('/test9')
        const container = page.locator('[data-testid="component-container"]')
        await expect(container).toHaveClass(/container/)
        await expect(container).toHaveClass(/mx-auto/)
        await expect(container).toHaveClass(/max-w-7xl/)
        await expect(container).toHaveClass(/px-4/)
      })

      await test.step('APP-COMPONENTS-PROPS-010: Renders complete component with all configuration applied', async () => {
        await page.goto('/test10')
        const button = page.locator('[data-testid="component-action-button"]')
        await expect(button).toHaveClass(/btn-primary/)
        await expect(button).toHaveAttribute('aria-label', 'Submit form')
        await expect(button).toHaveAttribute('data-action', 'submit')
        await expect(button).toHaveText('Submit')
      })

      // ── Server 2: steps 011-014 (with languages, unique component names per path) ──
      await startServerWithSchema({
        name: 'test-app',
        languages: {
          default: 'en',
          supported: [
            { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
            { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
          ],
          translations: {
            en: {
              'close.label': 'Close',
              'save.tooltip': 'Save changes',
              'menu.home': 'Home',
              'menu.products': 'Products',
              'menu.contact': 'Contact',
              'hero.tagline': 'Build your next great app',
              'footer.copyright': '© 2025 All rights reserved',
              'card.title': 'Product',
              'card.price': 'Price:',
              'card.action': 'Add to Cart',
            },
            fr: {
              'close.label': 'Fermer',
              'save.tooltip': 'Enregistrer les modifications',
            },
          },
        },
        components: [
          {
            name: 'action-button',
            type: 'button',
            props: {
              'aria-label': '$t:close.label',
              title: '$t:save.tooltip',
              className: 'btn btn-$variant',
            },
            children: ['×'],
          },
          {
            name: 'nav-menu',
            type: 'container',
            children: [
              { type: 'link', children: ['$t:menu.home'] },
              { type: 'link', children: ['$t:menu.products'] },
              { type: 'link', children: ['$t:menu.contact'] },
            ],
          },
          {
            name: 'hero-heading',
            type: 'text',
            content: '$t:hero.tagline',
          },
          {
            name: 'footer-text',
            type: 'container',
            content: '$t:footer.copyright',
          },
          {
            name: 'product-card',
            type: 'container',
            props: {
              className: 'card card-$variant',
              'data-product-id': '$productId',
            },
            children: [
              { type: 'text', element: 'h3', content: '$t:card.title' },
              { type: 'text', element: 'p', content: '$t:card.price' },
              { type: 'text', element: 'span', content: '$price' },
              {
                type: 'button',
                props: { 'aria-label': '$t:card.action' },
                children: ['$t:card.action'],
              },
            ],
          },
        ],
        pages: [
          {
            name: 'Form',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
            components: [{ component: 'action-button', vars: { variant: 'primary' } }],
          },
          {
            name: 'Nav',
            path: '/test2',
            meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
            components: [{ component: 'nav-menu' }],
          },
          {
            name: 'Landing',
            path: '/test3',
            meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
            components: [{ component: 'hero-heading' }, { component: 'footer-text' }],
          },
          {
            name: 'Shop',
            path: '/test4',
            meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
            components: [
              {
                component: 'product-card',
                vars: { variant: 'primary', productId: '12345', price: '$99.99' },
              },
            ],
          },
        ],
      })

      await test.step('APP-COMPONENTS-PROPS-011: Resolves translation tokens in component props during rendering', async () => {
        await page.goto('/')
        const html = await page.content()
        expect(html).not.toContain('$t:')
        expect(html).toContain('aria-label="Close"')
        expect(html).toContain('title="Save changes"')
        const button = page.locator('[data-testid="component-action-button"]')
        await expect(button).toHaveAttribute('aria-label', 'Close')
        await expect(button).toHaveAttribute('title', 'Save changes')
        await expect(button).toHaveClass(/btn-primary/)
      })

      await test.step('APP-COMPONENTS-PROPS-012: Resolves translation tokens in component children during rendering', async () => {
        await page.goto('/test2')
        const html = await page.content()
        expect(html).not.toContain('$t:')
        const nav = page.locator('[data-testid="component-nav-menu"]')
        await expect(nav.locator('a').nth(0)).toHaveText('Home')
        await expect(nav.locator('a').nth(1)).toHaveText('Products')
        await expect(nav.locator('a').nth(2)).toHaveText('Contact')
      })

      await test.step('APP-COMPONENTS-PROPS-013: Resolves translation tokens in component content during rendering', async () => {
        await page.goto('/test3')
        const html = await page.content()
        expect(html).not.toContain('$t:')
        await expect(page.locator('[data-testid="component-hero-heading"]')).toHaveText(
          'Build your next great app'
        )
        await expect(page.locator('[data-testid="component-footer-text"]')).toHaveText(
          '© 2025 All rights reserved'
        )
      })

      await test.step('APP-COMPONENTS-PROPS-014: Works with both translation tokens ($t:) and variable references ($variable)', async () => {
        await page.goto('/test4')
        const html = await page.content()
        expect(html).not.toContain('$t:')
        expect(html).not.toMatch(/\$(?!99\.99)[a-zA-Z]/)
        const card = page.locator('[data-testid="component-product-card"]')
        await expect(card).toHaveClass(/card-primary/)
        await expect(card).toHaveAttribute('data-product-id', '12345')
        await expect(card.locator('h3')).toHaveText('Product')
        await expect(card.locator('p')).toHaveText('Price:')
        await expect(card.locator('span')).toHaveText('$99.99')
        await expect(card.locator('button')).toHaveText('Add to Cart')
        await expect(card.locator('button')).toHaveAttribute('aria-label', 'Add to Cart')
      })

      // ── Server 3: lists, and an app declaring no version so `$app.version` resolves to nothing ──
      await startServerWithSchema(
        {
          name: 'test-app',
          pages: [
            {
              name: 'home',
              path: '/',
              components: [
                { type: 'text', element: 'h1', content: 'Release notes' },
                {
                  type: 'container',
                  element: 'ul',
                  props: { 'data-testid': 'footer-links' },
                  children: [
                    {
                      type: 'container',
                      element: 'li',
                      children: [{ type: 'link', props: { href: '/pricing' }, content: 'Pricing' }],
                    },
                    {
                      type: 'container',
                      element: 'li',
                      children: [{ type: 'link', props: { href: '/contact' }, content: 'Contact' }],
                    },
                  ],
                },
                {
                  type: 'container',
                  element: 'ol',
                  props: { 'data-testid': 'setup-steps' },
                  children: [
                    { type: 'container', element: 'li', children: ['Download the binary'] },
                    { type: 'container', element: 'li', children: ['Run sovrium start'] },
                  ],
                },
                {
                  type: 'text',
                  element: 'p',
                  content: '$app.version',
                  props: { 'data-probe': 'bare' },
                },
                {
                  type: 'text',
                  element: 'p',
                  content: '$app.version',
                  props: { 'data-probe': 'with-id', id: 'release' },
                },
                {
                  type: 'text',
                  element: 'p',
                  content: '$app.version',
                  props: { 'data-probe': 'with-role', role: 'status' },
                },
                {
                  type: 'text',
                  element: 'span',
                  content: '',
                  props: { 'data-probe': 'span-noid', className: 'tabular-nums' },
                },
                { type: 'text', element: 'h2', content: '', props: { 'data-probe': 'h2-noid' } },
              ],
            },
          ],
        },
        { freshDatabase: true }
      )

      await test.step('APP-COMPONENTS-PROPS-015: a ul or ol container holding li containers renders an HTML list', async () => {
        await page.goto('/')
        const links = page.locator('ul[data-testid="footer-links"]')
        await expect(links.locator(':scope > li')).toHaveCount(2)
        await expect(links.locator(':scope > li').nth(1).getByRole('link')).toHaveText('Contact')
        await expect(page.locator('ol[data-testid="setup-steps"] > li')).toHaveText([
          'Download the binary',
          'Run sovrium start',
        ])
        await expect(page.getByRole('list')).toHaveCount(2)
      })

      await test.step('APP-COMPONENTS-PROPS-019: a text resolving to nothing draws no element unless an id, a role or aria-live keeps it', async () => {
        await page.goto('/')
        await expect(page.getByRole('heading', { level: 1, name: 'Release notes' })).toBeVisible()
        await expect(page.locator('[data-probe="bare"]')).toHaveCount(0)
        await expect(page.locator('[data-probe="with-id"]')).toHaveCount(1)
        await expect(page.locator('[data-probe="with-role"]')).toHaveCount(1)
      })

      await test.step('APP-COMPONENTS-PROPS-018: a text authored with empty content renders its element, empty, with its attributes', async () => {
        await page.goto('/')
        const span = page.locator('[data-probe="span-noid"]')
        await expect(span).toHaveCount(1)
        await expect(span).toHaveText('')
        await expect(span).toHaveClass(/tabular-nums/)
        await expect(page.locator('h2[data-probe="h2-noid"]')).toHaveCount(1)
      })

      // ── Refusals at boot: a list and its items nest the way HTML does ──
      const listApp = (components: readonly unknown[]) =>
        ({
          name: 'test-app',
          pages: [{ name: 'home', path: '/', components }],
        }) as unknown as Parameters<typeof startServerWithSchema>[0]
      const listItem = { type: 'container', element: 'li', children: ['Pricing'] }

      await test.step('APP-COMPONENTS-PROPS-016: an li container outside a ul or ol container is refused at boot, naming its path', async () => {
        await expect(
          startServerWithSchema(
            listApp([{ type: 'container', element: 'nav', children: [listItem] }])
          )
        ).rejects.toThrow(/^(?=[\s\S]*\bli\b)(?=[\s\S]*components\W*0\W*children\W*0)/)
      })

      await test.step('APP-COMPONENTS-PROPS-017: a ul or ol container holding something other than an li container is refused at boot, naming its path', async () => {
        await expect(
          startServerWithSchema(
            listApp([
              {
                type: 'container',
                element: 'ul',
                children: [
                  listItem,
                  { type: 'link', props: { href: '/contact' }, content: 'Contact' },
                ],
              },
            ])
          )
        ).rejects.toThrow(/^(?=[\s\S]*\bli\b)(?=[\s\S]*components\W*0\W*children\W*1)/)
      })
    }
  )
})
