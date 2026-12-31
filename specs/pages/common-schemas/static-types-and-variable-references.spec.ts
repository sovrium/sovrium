/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { expectTokenBound, expectTokenValue } from '@/specs/fixtures/token-contract'

test.use({ serverMode: 'inprocess' })

/**
 * A route segment a visitor typed, decoded: an image tag whose error handler
 * would run script. The route-value criteria open a tag page at this address.
 */
const HOSTILE_SLUG = '<img src=x onerror=alert(1)>'
const HOSTILE_PATH = `/tags/${encodeURIComponent(HOSTILE_SLUG)}`

/** Each escaped token of {@link ESCAPE_APP}, by the test id of the node that prints it. */
const ESCAPED_TOKENS = {
  'escaped-app': '$app.name',
  'escaped-param': '$param.slip',
  'escaped-query': '$query.q',
  'escaped-var': '$berth',
  'escaped-t': '$t:greeting',
  'escaped-design': '$design.colors.primary',
  'escaped-env': '$env.HARBOUR_CODE',
  'escaped-window': '$window.location',
} as const

/**
 * A slip page reading every root an anonymous page can: the app, a route
 * parameter, the query, a page variable, a translation, a design token, a
 * declared env variable and the window. Each escaped token sits in its own
 * node, and four of them have a live twin, the control that they still fill.
 */
const ESCAPE_APP = {
  name: 'harbour-studio',
  env: [{ key: 'HARBOUR_CODE', description: 'The harbour office code.', required: false }],
  design: { colors: { primary: '#0f766e' } },
  languages: {
    default: 'en',
    supported: [{ code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' as const }],
    translations: { en: { greeting: 'Hello sailor' } },
  },
  pages: [
    {
      name: 'slip',
      path: '/slips/:slip',
      vars: { berth: 'B12' },
      components: [
        ...Object.entries(ESCAPED_TOKENS).map(([testid, token]) => ({
          type: 'text' as const,
          props: { 'data-testid': testid },
          content: `Escaped \\${token}`,
        })),
        { type: 'text' as const, props: { 'data-testid': 'live-app' }, content: 'Live $app.name' },
        {
          type: 'text' as const,
          props: { 'data-testid': 'live-param' },
          content: 'Live $param.slip',
        },
        { type: 'text' as const, props: { 'data-testid': 'live-var' }, content: 'Live $berth' },
        { type: 'text' as const, props: { 'data-testid': 'live-t' }, content: '$t:greeting' },
      ],
    },
  ],
}

/**
 * Every escape criterion in one app, so the regression boots it once: the
 * anonymous slip page also carries the attribute and image cases, the status
 * template sits on `/slips`, the backslash rules on `/notes`, and an account
 * page behind sign-in documents the user tokens. Each @spec keeps its own
 * smaller app.
 */
const ESCAPE_REGRESSION_APP = {
  ...ESCAPE_APP,
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  components: [
    {
      name: 'status-card',
      type: 'container' as const,
      inputs: { label: { kind: 'text' as const }, note: { kind: 'slot' as const } },
      children: [
        {
          type: 'text' as const,
          props: { 'data-testid': 'own' },
          content: 'Write \\$label for the status, here $label',
        },
        { type: 'container' as const, props: { 'data-testid': 'note' }, children: '$slots.note' },
      ],
    },
  ],
  pages: [
    ...ESCAPE_APP.pages.map((slip) => ({
      ...slip,
      components: [
        ...slip.components,
        {
          type: 'text' as const,
          props: {
            'data-testid': 'attrs',
            'data-template': '\\$app.name',
            title: 'Slip \\$param.slip',
            'aria-label': 'Berth \\$berth',
          },
          content: 'Mooring card',
        },
        {
          type: 'image' as const,
          props: {
            'data-testid': 'quay',
            src: '/quay.avif',
            alt: 'The quay of \\$app.name at \\$query.q',
          },
        },
      ],
    })),
    {
      name: 'tag',
      path: '/tags/:slug',
      meta: { title: 'Posts tagged $param.slug' },
      components: [
        { type: 'text' as const, content: 'Tagged posts' },
        {
          type: 'container' as const,
          props: { 'data-testid': 'heading' },
          content: '<h1>Posts tagged $param.slug</h1>',
        },
        {
          type: 'tabs' as const,
          defaultTab: 'posts',
          panels: [
            { id: 'posts', label: 'Posts' },
            { id: 'photos', label: 'Photos' },
          ],
          children: [
            {
              type: 'container' as const,
              props: { 'data-testid': 'posts-heading' },
              content: '<h2>Posts tagged $param.slug</h2>',
            },
            { type: 'text' as const, content: 'No photos yet.' },
          ],
        },
      ],
    },
    {
      name: 'tickets',
      path: '/tickets',
      query: {
        status: { default: 'open', enum: ['open', 'closed', '<unassigned>'] },
      },
      components: [
        {
          type: 'container' as const,
          props: { 'data-testid': 'summary' },
          content: '<p>Showing tickets: $query.status</p>',
        },
      ],
    },
    {
      name: 'slips',
      path: '/slips',
      components: [
        {
          component: 'status-card',
          vars: { label: 'Paid to \\$app.name' },
          slots: { note: [{ type: 'text' as const, content: 'Fees go to \\$app.name' }] },
        },
      ],
    },
    {
      name: 'notes',
      path: '/notes',
      components: [
        {
          type: 'text' as const,
          props: { 'data-testid': 'double' },
          content: 'Write \\\\$app.name',
        },
        {
          type: 'text' as const,
          props: { 'data-testid': 'path' },
          content: 'Saved in C:\\Harbour\\notes',
        },
        {
          type: 'text' as const,
          props: { 'data-testid': 'price' },
          content: 'A berth costs 5$ a night, \\$5 a week',
        },
      ],
    },
    {
      name: 'account',
      path: '/account',
      access: { require: 'authenticated' as const },
      components: [
        {
          type: 'text' as const,
          props: { 'data-testid': 'current-user' },
          content: 'Escaped \\$currentUser.email',
        },
        {
          type: 'text' as const,
          props: { 'data-testid': 'user' },
          content: 'Escaped \\$user.name',
        },
        {
          type: 'text' as const,
          props: { 'data-testid': 'session' },
          content: 'Escaped \\$session.expiresAt',
        },
      ],
    },
  ],
}

/**
 * E2E Tests for Static Types and Variable References
 *
 * Source: src/domain/models/app/pages/common/
 *
 * Consolidates:
 * - primitive-definitions.spec.ts (12 specs: APP-PAGES-DEFINITIONS-001..012)
 * - variable-references.spec.ts   (8 specs: APP-PAGES-VARREF-001..008)
 *
 * Test Organization:
 * 1. @spec tests - One per spec in schema (20 tests) - Exhaustive acceptance criteria
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 */

/**
 * A harbour office whose design declares its brand and a mist colour, and a
 * notice whose text colour reads `$design.colors.<colour>`.
 */
const harbourNoticeApp = (colour: string) => ({
  name: 'harbour-office',
  design: { colors: { brand: '#0f766e', 'harbour-mist': '#cbd5e1' } },
  pages: [
    {
      name: 'notice',
      path: '/notice',
      components: [
        {
          type: 'text' as const,
          props: { 'data-testid': 'notice', style: { color: `$design.colors.${colour}` } },
          content: 'Berth B12',
        },
      ],
    },
  ],
})

/** `sovrium validate` run on `config`, written to a fresh directory as `app.yaml` (JSON is YAML). */
const validateConfig = async (config: object) => {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-design-refs-'))
  try {
    const path = join(dir, 'app.yaml')
    await writeFile(path, JSON.stringify(config, null, 2), 'utf-8')
    return await captureCliCommand('validate', [path])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

test.describe('US-PAGES-COMMON-SCHEMAS-STATIC-TYPES: Static Types and Variable References', () => {
  // ============================================================================
  // SPECIFICATION TESTS (@spec)
  // One test per spec in schema - defines EXHAUSTIVE acceptance criteria
  // ============================================================================

  test(
    'APP-PAGES-DEFINITIONS-001: should validate as nonEmptyString',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a non-empty string
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'hello',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
            components: [],
          },
        ],
      })

      // WHEN: value is 'hello'
      await page.goto('/')

      // THEN: it should validate as nonEmptyString
      await expect(page.locator('[data-testid="page-hello"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DEFINITIONS-002: should validate as kebabCase pattern',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a kebab-case string
      await startServerWithSchema({
        name: 'test-app',
        components: [{ name: 'my-component-name', type: 'container' }],
        pages: [
          {
            name: 'test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test' },
            components: [{ component: 'my-component-name', vars: {} }],
          },
        ],
      })

      // WHEN: value is 'my-component-name'
      await page.goto('/')

      // THEN: it should validate as kebabCase pattern
      await expect(page.locator('[data-testid="component-my-component-name"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DEFINITIONS-003: should validate as variableName pattern',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a variable name
      await startServerWithSchema({
        name: 'test-app',
        components: [{ name: 'test-component', type: 'text', content: '$myVariable123' }],
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test' },
            components: [{ component: 'test-component', vars: { myVariable123: 'Hello' } }],
          },
        ],
      })

      // WHEN: value is 'myVariable123'
      await page.goto('/')

      // THEN: it should validate as variableName pattern
      await expect(page.locator('[data-testid="component-test-component"]')).toHaveText('Hello')
    }
  )

  test(
    'APP-PAGES-DEFINITIONS-004: should validate as variableReference pattern',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a string with variable reference
      await startServerWithSchema({
        name: 'test-app',
        components: [{ name: 'welcome', type: 'text', content: 'Welcome to $siteName' }],
        pages: [
          {
            name: 'test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
            components: [{ component: 'welcome', vars: { siteName: 'My Site' } }],
          },
        ],
      })

      // WHEN: value is 'Welcome to $siteName'
      await page.goto('/')

      // THEN: it should validate as variableReference pattern
      await expect(page.locator('[data-testid="component-welcome"]')).toHaveText(
        'Welcome to My Site'
      )
    }
  )

  test(
    'APP-PAGES-DEFINITIONS-005: should validate as hexColor pattern',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a 6-digit hex color
      await startServerWithSchema({
        name: 'test-app',
        design: { colors: { custom: '#FF5733' } },
        pages: [
          {
            name: 'test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
            components: [
              { type: 'container', props: { className: 'bg-custom' }, children: ['Test'] },
            ],
          },
        ],
      })

      // WHEN: value is '#FF5733'
      await page.goto('/')

      // THEN: it should validate as hexColor pattern — the author colour becomes
      // the `custom` token, and the author's `bg-custom` utility paints it
      const element = page.locator('div.bg-custom')
      await expectTokenValue(element, ['--color-custom'], '#FF5733')
      await expectTokenBound(element, 'background-color', ['--color-custom'])
    }
  )

  test(
    'APP-PAGES-DEFINITIONS-006: should validate as url with http/https protocol',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an HTTP URL
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: {
              lang: 'en-US',
              title: 'Test',
              openGraph: { image: 'https://example.com/image.jpg' },
            },
            components: [],
          },
        ],
      })

      // WHEN: value is 'https://example.com/path'
      await page.goto('/')

      // THEN: it should validate as url with http/https protocol
      await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
        'content',
        'https://example.com/image.jpg'
      )
    }
  )

  test(
    'APP-PAGES-DEFINITIONS-007: should validate as relativePath pattern',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a relative path
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test' },
            components: [{ type: 'image', props: { src: './public/logo.svg', alt: 'Logo' } }],
          },
        ],
      })

      // WHEN: value is './public/logo.svg'
      await page.goto('/')

      // THEN: it should validate as relativePath pattern
      await expect(page.locator('img[src="./public/logo.svg"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DEFINITIONS-008: should validate as emailAddress format',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an email address
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test' },
            components: [
              { type: 'link', props: { href: 'mailto:user@example.com' }, children: ['Contact'] },
            ],
          },
        ],
      })

      // WHEN: value is 'user@example.com'
      await page.goto('/')

      // THEN: it should validate as emailAddress format
      await expect(page.locator('a[href="mailto:user@example.com"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DEFINITIONS-009: should validate as className',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Tailwind CSS classes
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test' },
            components: [
              {
                type: 'container',
                props: { className: 'text-center bg-blue-500 p-4' },
                children: ['Content'],
              },
            ],
          },
        ],
      })

      // WHEN: value is 'text-center bg-blue-500 p-4'
      await page.goto('/')

      // THEN: it should validate as className
      const element = page.locator('div.text-center')
      await expect(element).toHaveClass(/text-center/)
      await expect(element).toHaveClass(/bg-blue-500/)
      await expect(element).toHaveClass(/p-4/)
    }
  )

  test(
    'APP-PAGES-DEFINITIONS-010: should validate as iconName enum',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an icon from the icon library
      await startServerWithSchema({
        name: 'test-app',
        components: [
          {
            name: 'icon-component',
            type: 'container',
            children: [{ type: 'icon', props: { name: 'arrow-right' } }],
          },
        ],
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test' },
            components: [{ component: 'icon-component', vars: {} }],
          },
        ],
      })

      // WHEN: value is 'arrow-right'
      await page.goto('/')

      // THEN: it should validate as iconName enum
      await expect(page.locator('[data-testid="icon-arrow-right"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DEFINITIONS-011: should validate as dimensions object',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: dimensions with width and height
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test' },
            components: [
              {
                type: 'image',
                props: { src: '/image.jpg', width: 800, height: 600 },
              },
            ],
          },
        ],
      })

      // WHEN: value is { width: 800, height: 600 }
      await page.goto('/')

      // THEN: it should validate as dimensions object
      const img = page.locator('img[src="/image.jpg"]')
      await expect(img).toHaveAttribute('width', '800')
      await expect(img).toHaveAttribute('height', '600')
    }
  )

  test(
    'APP-PAGES-DEFINITIONS-012: should provide comprehensive icon set for all UI needs',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: multiple icon names in the library
      await startServerWithSchema({
        name: 'test-app',
        components: [
          {
            name: 'icons',
            type: 'container',
            children: [
              { type: 'icon', props: { name: 'arrow-right' } },
              { type: 'icon', props: { name: 'check' } },
              { type: 'icon', props: { name: 'user' } },
              { type: 'icon', props: { name: 'star' } },
              { type: 'icon', props: { name: 'heart' } },
            ],
          },
        ],
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test' },
            components: [{ component: 'icons', vars: {} }],
          },
        ],
      })

      // WHEN: 70+ icon names are defined (arrow-right, check, user, star, etc.)
      await page.goto('/')

      // THEN: it should provide comprehensive icon set for all UI needs
      await expect(page.locator('[data-testid="icon-arrow-right"]')).toBeVisible()
      await expect(page.locator('[data-testid="icon-check"]')).toBeVisible()
      await expect(page.locator('[data-testid="icon-user"]')).toBeVisible()
      await expect(page.locator('[data-testid="icon-star"]')).toBeVisible()
      await expect(page.locator('[data-testid="icon-heart"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-VARREF-001: should validate variable syntax',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a simple variable reference
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'home',
            path: '/',
            vars: {
              color: 'blue',
            },
            components: [
              {
                type: 'text',
                props: { 'data-testid': 'text' },
                content: '$color',
              },
            ],
          },
        ],
      })

      // WHEN: value is '$color'
      await page.goto('/')

      // THEN: it should validate and replace variable syntax
      await expect(page.locator('[data-testid="text"]')).toHaveText('blue')
    }
  )

  test(
    'APP-PAGES-VARREF-002: should accept camelCase variable names',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a variable reference with camelCase name
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'home',
            path: '/',
            vars: {
              primaryText: 'Welcome to our site',
            },
            components: [
              {
                type: 'text',
                props: { 'data-testid': 'text' },
                content: '$primaryText',
              },
            ],
          },
        ],
      })

      // WHEN: value is '$primaryText'
      await page.goto('/')

      // THEN: it should accept camelCase variable names
      await expect(page.locator('[data-testid="text"]')).toHaveText('Welcome to our site')
    }
  )

  test(
    'APP-PAGES-VARREF-003: should accept variable at start of string',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a string with variable at the start
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'home',
            path: '/',
            vars: {
              siteName: 'Sovrium',
            },
            components: [
              {
                type: 'text',
                props: { 'data-testid': 'text' },
                content: '$siteName is the best',
              },
            ],
          },
        ],
      })

      // WHEN: value is '$siteName is the best'
      await page.goto('/')

      // THEN: it should accept variable at start of string
      await expect(page.locator('[data-testid="text"]')).toHaveText('Sovrium is the best')
    }
  )

  test(
    'APP-PAGES-VARREF-004: should accept variable in middle of string',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a string with variable in the middle
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'home',
            path: '/',
            vars: {
              siteName: 'Sovrium',
            },
            components: [
              {
                type: 'text',
                props: { 'data-testid': 'text' },
                content: 'Welcome to $siteName today',
              },
            ],
          },
        ],
      })

      // WHEN: value is 'Welcome to $siteName today'
      await page.goto('/')

      // THEN: it should accept variable in middle of string
      await expect(page.locator('[data-testid="text"]')).toHaveText('Welcome to Sovrium today')
    }
  )

  test(
    'APP-PAGES-VARREF-005: should accept variable at end of string',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a string with variable at the end
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'home',
            path: '/',
            vars: {
              primaryColor: 'blue',
            },
            components: [
              {
                type: 'text',
                props: { 'data-testid': 'text' },
                content: 'The color is $primaryColor',
              },
            ],
          },
        ],
      })

      // WHEN: value is 'The color is $primaryColor'
      await page.goto('/')

      // THEN: it should accept variable at end of string
      await expect(page.locator('[data-testid="text"]')).toHaveText('The color is blue')
    }
  )

  test(
    'APP-PAGES-VARREF-006: should accept multiple $variable references',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a string with multiple variables
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'home',
            path: '/',
            vars: {
              productName: 'Pro Plan',
              price: '$29.99',
            },
            components: [
              {
                type: 'text',
                props: { 'data-testid': 'text' },
                content: 'The $productName costs $price',
              },
            ],
          },
        ],
      })

      // WHEN: value is 'The $productName costs $price'
      await page.goto('/')

      // THEN: it should accept multiple $variable references
      await expect(page.locator('[data-testid="text"]')).toHaveText('The Pro Plan costs $29.99')
    }
  )

  test(
    'APP-PAGES-VARREF-007: should accept alphanumeric variable names',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a variable reference with numbers in name
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'home',
            path: '/',
            vars: {
              color1: 'red',
              size2x: 'large',
            },
            components: [
              {
                type: 'text',
                props: { 'data-testid': 'text' },
                content: 'Color: $color1, Size: $size2x',
              },
            ],
          },
        ],
      })

      // WHEN: value is '$color1' or '$size2x'
      await page.goto('/')

      // THEN: it should accept alphanumeric variable names
      await expect(page.locator('[data-testid="text"]')).toHaveText('Color: red, Size: large')
    }
  )

  test(
    'APP-PAGES-VARREF-008: should support variable composition patterns',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: complex variable combination
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'home',
            path: '/',
            vars: {
              icon: 'fa-home',
              size: 'lg',
            },
            components: [
              {
                type: 'icon',
                props: {
                  className: '$icon-$size',
                },
              },
            ],
          },
        ],
      })

      // WHEN: value is '$icon-$size' for dynamic icon sizing
      await page.goto('/')

      // THEN: it should support variable composition patterns
      await expect(page.locator('[data-testid="icon"]')).toHaveClass(/fa-home-lg/)
    }
  )

  test(
    'APP-PAGES-VARREF-009: a backslash before a token prints the bare token as text, once, for every root an anonymous page reads, beside the same tokens filled',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a harbour page at a route with a parameter, with a page variable, a
      // translation, a design colour and a declared env variable, each written twice:
      // once as a live token, once escaped with a backslash
      await startServerWithSchema(ESCAPE_APP)

      // WHEN: the page is opened with a query parameter set
      await page.goto('/slips/slip-9?q=findme')

      // THEN: every escaped token prints as written, without its backslash
      for (const [testid, token] of Object.entries(ESCAPED_TOKENS)) {
        // soft, so a failure names every root that does not honour the escape
        await expect.soft(page.getByTestId(testid), testid).toHaveText(`Escaped ${token}`)
      }

      // AND: none of them was filled, so neither the query value nor the slip leaks
      const body = await page.locator('body').innerText()
      expect(body).not.toContain('findme')
      expect(body).not.toContain('\\')

      // AND: the same tokens unescaped still fill (the control: the escape is what differs)
      await expect(page.getByTestId('live-app')).toHaveText('Live harbour-studio')
      await expect(page.getByTestId('live-param')).toHaveText('Live slip-9')
      await expect(page.getByTestId('live-var')).toHaveText('Live B12')
      await expect(page.getByTestId('live-t')).toHaveText('Hello sailor')
    }
  )

  test(
    'APP-PAGES-VARREF-010: a backslash before a token prints the bare token in an attribute, an image alternative text and an accessible label',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: escaped tokens in a data attribute, a title, an aria-label and an image alt
      await startServerWithSchema({
        name: 'harbour-studio',
        pages: [
          {
            name: 'slip',
            path: '/slips/:slip',
            vars: { berth: 'B12' },
            components: [
              {
                type: 'text',
                props: {
                  'data-testid': 'attrs',
                  'data-template': '\\$app.name',
                  title: 'Slip \\$param.slip',
                  'aria-label': 'Berth \\$berth',
                },
                content: 'Mooring card',
              },
              {
                type: 'image',
                props: {
                  'data-testid': 'quay',
                  src: '/quay.avif',
                  alt: 'The quay of \\$app.name at \\$query.q',
                },
              },
            ],
          },
        ],
      })

      // WHEN: the page is opened with a query parameter set
      await page.goto('/slips/slip-9?q=findme')

      // THEN: each attribute holds the bare token, as written, without its backslash
      const card = page.getByTestId('attrs')
      await expect(card).toHaveAttribute('data-template', '$app.name')
      await expect(card).toHaveAttribute('title', 'Slip $param.slip')
      await expect(card).toHaveAttribute('aria-label', 'Berth $berth')
      await expect(page.getByTestId('quay')).toHaveAttribute(
        'alt',
        'The quay of $app.name at $query.q'
      )
    }
  )

  test(
    'APP-PAGES-VARREF-011: a backslash before a token of the signed-in user, their account or their session prints the bare token, never the user',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: an account page, behind sign-in, that documents the user tokens
      await startServerWithSchema({
        name: 'harbour-studio',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        pages: [
          {
            name: 'account',
            path: '/account',
            access: { require: 'authenticated' },
            components: [
              {
                type: 'text',
                props: { 'data-testid': 'current-user' },
                content: 'Escaped \\$currentUser.email',
              },
              { type: 'text', props: { 'data-testid': 'user' }, content: 'Escaped \\$user.name' },
              {
                type: 'text',
                props: { 'data-testid': 'session' },
                content: 'Escaped \\$session.expiresAt',
              },
            ],
          },
        ],
      })
      await createAuthenticatedUser({ email: 'ines.marin@harbour.example', name: 'Inès Marin' })

      // WHEN: the signed-in user opens the page
      await page.goto('/account')

      // THEN: each token prints as written, without its backslash
      await expect(page.getByTestId('current-user')).toHaveText('Escaped $currentUser.email')
      await expect(page.getByTestId('user')).toHaveText('Escaped $user.name')
      await expect(page.getByTestId('session')).toHaveText('Escaped $session.expiresAt')

      // AND: nothing of the user reaches the page through them
      const body = await page.locator('body').innerText()
      expect(body).not.toContain('ines.marin@harbour.example')
      expect(body).not.toContain('Inès Marin')
    }
  )

  test(
    'APP-PAGES-VARREF-012: a backslash before a token prints the bare token inside a template, in its own text, an input value and a slot, and is never filled afterwards',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a status template declaring a `label` input and a `note` slot, whose own
      // text escapes `$label`, placed with a value and a slot child that escape app tokens
      await startServerWithSchema({
        name: 'harbour-studio',
        components: [
          {
            name: 'status-card',
            type: 'container',
            inputs: { label: { kind: 'text' }, note: { kind: 'slot' } },
            children: [
              {
                type: 'text',
                props: { 'data-testid': 'own' },
                content: 'Write \\$label for the status, here $label',
              },
              { type: 'container', props: { 'data-testid': 'note' }, children: '$slots.note' },
            ],
          },
        ],
        pages: [
          {
            name: 'slips',
            path: '/slips',
            components: [
              {
                component: 'status-card',
                vars: { label: 'Paid to \\$app.name' },
                slots: { note: [{ type: 'text', content: 'Fees go to \\$app.name' }] },
              },
            ],
          },
        ],
      })

      // WHEN: the page is opened
      await page.goto('/slips')

      // THEN: the template's escaped placeholder prints as written beside the filled one,
      // and the escaped token inside the input value prints as written too: the template
      // pass drops the backslash once, and no later pass fills what it printed
      await expect(page.getByTestId('own')).toHaveText(
        'Write $label for the status, here Paid to $app.name'
      )

      // AND: the slot child, read in the page's scope, prints its escaped token as written
      await expect(page.getByTestId('note')).toHaveText('Fees go to $app.name')
    }
  )

  test(
    'APP-PAGES-VARREF-013: only the one backslash directly before a token is consumed, and a backslash or a dollar that starts no token prints as written',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: texts holding two backslashes before a token, a path with backslashes,
      // and dollars that start no name
      await startServerWithSchema({
        name: 'harbour-studio',
        pages: [
          {
            name: 'notes',
            path: '/notes',
            components: [
              {
                type: 'text',
                props: { 'data-testid': 'double' },
                content: 'Write \\\\$app.name',
              },
              {
                type: 'text',
                props: { 'data-testid': 'path' },
                content: 'Saved in C:\\Harbour\\notes',
              },
              {
                type: 'text',
                props: { 'data-testid': 'price' },
                content: 'A berth costs 5$ a night, \\$5 a week',
              },
            ],
          },
        ],
      })

      // WHEN: the page is opened
      await page.goto('/notes')

      // THEN: of two backslashes, the one before the token is consumed and the other prints;
      // the token itself is never filled
      await expect(page.getByTestId('double')).toHaveText('Write \\$app.name')

      // AND: a backslash before anything but a token prints as written
      await expect(page.getByTestId('path')).toHaveText('Saved in C:\\Harbour\\notes')
      await expect(page.getByTestId('price')).toHaveText('A berth costs 5$ a night, \\$5 a week')
    }
  )

  test(
    'APP-PAGES-VARREF-014: a route value inside HTML content is shown as text, never as markup',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema }) => {
      // GIVEN: a tag page whose heading block is written as HTML and names the route segment
      await startServerWithSchema({
        name: 'field-journal',
        pages: [
          {
            name: 'tag',
            path: '/tags/:slug',
            components: [
              {
                type: 'container',
                props: { 'data-testid': 'heading' },
                content: '<h1>Posts tagged $param.slug</h1>',
              },
            ],
          },
        ],
      })
      const dialogs: string[] = []
      page.on('dialog', async (dialog) => {
        dialogs.push(dialog.message())
        await dialog.dismiss()
      })

      // WHEN: a visitor opens the tag page with a segment that is itself an image tag
      await page.goto(HOSTILE_PATH)

      // THEN: the heading shows the segment as the words the visitor typed
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(
        `Posts tagged ${HOSTILE_SLUG}`
      )

      // AND: no element was made from it, so its handler never ran
      await expect(page.getByTestId('heading').locator('img')).toHaveCount(0)
      expect(dialogs).toEqual([])

      // AND: the served page carries the segment escaped, not as a tag
      const html = await (await request.get(HOSTILE_PATH)).text()
      expect(html).toContain('Posts tagged &lt;img src=x onerror=alert(1)&gt;')
      expect(html).not.toContain('<img src=x onerror=alert(1)>')

      // AND: a harmless segment still fills the same heading (the control)
      await page.goto('/tags/sailing')
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Posts tagged sailing')
    }
  )

  test(
    'APP-PAGES-VARREF-015: a query value inside HTML content is shown as text, never as markup',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema }) => {
      // GIVEN: a ticket page opening a `status` query input whose allowed values
      // include a bracketed placeholder, and a summary written as HTML that names it
      await startServerWithSchema({
        name: 'help-desk',
        pages: [
          {
            name: 'tickets',
            path: '/tickets',
            query: {
              status: { default: 'open', enum: ['open', 'closed', '<unassigned>'] },
            },
            components: [
              {
                type: 'container',
                props: { 'data-testid': 'summary' },
                content: '<p>Showing tickets: $query.status</p>',
              },
            ],
          },
        ],
      })

      // WHEN: the page is opened with the bracketed value selected
      await page.goto('/tickets?status=%3Cunassigned%3E')

      // THEN: the summary shows the value as written, brackets included
      await expect(page.getByTestId('summary')).toHaveText('Showing tickets: <unassigned>')

      // AND: the served page carries it escaped, so the browser made no element of it
      const html = await (await request.get('/tickets?status=%3Cunassigned%3E')).text()
      expect(html).toContain('Showing tickets: &lt;unassigned&gt;')
      await expect(page.getByTestId('summary').locator('unassigned')).toHaveCount(0)

      // AND: a plain value still fills the same summary (the control)
      await page.goto('/tickets?status=closed')
      await expect(page.getByTestId('summary')).toHaveText('Showing tickets: closed')
    }
  )

  test(
    'APP-PAGES-VARREF-016: a route value inside HTML content of a tab panel is shown as text, never as markup',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a tag page with two tabs, the default panel holding an HTML heading
      // that names the route segment
      await startServerWithSchema({
        name: 'field-journal',
        pages: [
          {
            name: 'tag',
            path: '/tags/:slug',
            components: [
              {
                type: 'tabs',
                defaultTab: 'posts',
                panels: [
                  { id: 'posts', label: 'Posts' },
                  { id: 'photos', label: 'Photos' },
                ],
                children: [
                  {
                    type: 'container',
                    props: { 'data-testid': 'posts-heading' },
                    content: '<h2>Posts tagged $param.slug</h2>',
                  },
                  { type: 'text', content: 'No photos yet.' },
                ],
              },
            ],
          },
        ],
      })
      const dialogs: string[] = []
      page.on('dialog', async (dialog) => {
        dialogs.push(dialog.message())
        await dialog.dismiss()
      })

      // WHEN: a visitor opens the tag page with a segment that is itself an image tag
      await page.goto(HOSTILE_PATH)

      // THEN: the panel's heading shows the segment as the words the visitor typed
      const panel = page.getByRole('tabpanel', { name: 'Posts' })
      await expect(panel.getByRole('heading', { level: 2 })).toHaveText(
        `Posts tagged ${HOSTILE_SLUG}`
      )

      // AND: no element was made from it, so its handler never ran
      await expect(panel.locator('img')).toHaveCount(0)
      expect(dialogs).toEqual([])
    }
  )

  test(
    'APP-PAGES-VARREF-017: a route value in the page title is shown as the plain words, without escape entities',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a tag page whose title names the route segment
      await startServerWithSchema({
        name: 'field-journal',
        pages: [
          {
            name: 'tag',
            path: '/tags/:slug',
            meta: { title: 'Posts tagged $param.slug' },
            components: [{ type: 'text', content: 'Tagged posts' }],
          },
        ],
      })

      // WHEN: a visitor opens the tag page with a segment that is itself an image tag
      await page.goto(HOSTILE_PATH)

      // THEN: the browser tab reads the segment as typed, neither as a tag nor as entities
      await expect(page).toHaveTitle(`Posts tagged ${HOSTILE_SLUG}`)
      await expect(page.locator('head img')).toHaveCount(0)
    }
  )

  // A design reference (`$design.colors.<name>`) is filled wherever a page
  // fills its other references: in a component's props, in a nested style
  // value and in its text. A reference to a colour the design does not
  // declare is refused when the app is read, naming the colour, so a
  // reference that validates always draws.

  test(
    'APP-PAGES-VARREF-018: a design colour reference in a prop, a style value and a text is filled with the colour',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a harbour office whose design declares its brand colour, and a
      // notice reading it in a data attribute, in its text colour and in its words
      await startServerWithSchema({
        name: 'harbour-office',
        design: { colors: { brand: '#0f766e' } },
        pages: [
          {
            name: 'notice',
            path: '/notice',
            components: [
              {
                type: 'text',
                props: {
                  'data-testid': 'brand-notice',
                  'data-tone': '$design.colors.brand',
                  style: { color: '$design.colors.brand' },
                },
                content: 'Flag colour $design.colors.brand',
              },
              { type: 'text', props: { 'data-testid': 'plain-notice' }, content: 'Berth B12' },
            ],
          },
        ],
      })

      // WHEN: a visitor opens the notice
      await page.goto('/notice')
      const notice = page.getByTestId('brand-notice')

      // THEN (control): a text without a design reference is drawn as written
      await expect(page.getByTestId('plain-notice')).toHaveText('Berth B12')

      // THEN: the attribute, the text colour and the words carry the colour
      await expect(notice).toHaveAttribute('data-tone', '#0f766e')
      await expect(notice).toHaveCSS('color', 'rgb(15, 118, 110)')
      await expect(notice).toHaveText('Flag colour #0f766e')

      // AND: the reference is nowhere left as written
      const html = await (await page.request.get('/notice')).text()
      expect(html).not.toContain('$design.')
    }
  )

  test(
    'APP-PAGES-VARREF-019: a design colour reference naming a colour the design does not declare is refused at validate and at start, naming the colour, where it is read and to declare it, and validates once the design declares it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a notice whose text colour reads `$design.colors.harbour-mist`,
      // a colour the design does not declare
      const undeclared = {
        ...harbourNoticeApp('harbour-mist'),
        design: { colors: { brand: '#0f766e' } },
      }
      const refusal =
        'pages[0].components[0].props.style.color reads $design.colors.harbour-mist, a colour design.colors does not declare. Declare "harbour-mist" under design.colors, or name a colour it declares.'

      // WHEN: `sovrium validate` reads the app
      const refused = await validateConfig(undeclared)

      // THEN: it is refused, naming the colour, where it is read and the two
      // ways out
      expect(refused.exitCode, refused.stderr).toBe(1)
      expect(refused.stderr).toContain(refusal)
      expect(refused.stderr).not.toMatch(/Warning:.*harbour-mist/)

      // AND: the app does not start either, for the same reason
      await expect(startServerWithSchema(undeclared)).rejects.toThrow(refusal)

      // WHEN (control): the design declares the colour
      const declared = await validateConfig(harbourNoticeApp('harbour-mist'))

      // THEN: the same app validates, with nothing said about it
      expect(declared.exitCode, declared.stderr).toBe(0)
      expect(declared.stderr).not.toContain('harbour-mist')
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE hand-written test covering every implemented @spec scenario.
  //
  // Four boots: the component definitions, the page-level meta, one app with a
  // page per variable-reference criterion, and one app holding every escape
  // criterion (its account page behind sign-in, visited last). Configs that can
  // share an app share one, each criterion on its own page.
  // ============================================================================

  test(
    'APP-PAGES-COMMON-SCHEMAS-STATIC-TYPES-REGRESSION: user can complete full static-types workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      test.setTimeout(240_000)

      const resetPublicSchema = async () => {
        await executeQuery([
          `DROP SCHEMA IF EXISTS public CASCADE`,
          `CREATE SCHEMA public`,
          `GRANT ALL ON SCHEMA public TO public`,
          `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'system' AND table_name = 'schema_checksum') THEN EXECUTE 'TRUNCATE system.schema_checksum'; END IF; END $$;`,
          `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'auth' AND table_name = 'user') THEN EXECUTE 'TRUNCATE TABLE auth."user" CASCADE'; END IF; END $$;`,
        ])
      }

      // =========================================================================
      // GROUP 1: Definitions — component-based tests with variable substitution
      // Covers DEFINITIONS-002, 003, 004, 010, 012
      // =========================================================================
      await test.step('Setup: Start server with component-based definitions', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          components: [
            { name: 'my-component-name', type: 'container' },
            { name: 'test-component', type: 'container', content: '$myVariable123' },
            { name: 'welcome', type: 'container', content: 'Welcome to $siteName' },
            {
              name: 'icon-component',
              type: 'container',
              children: [{ type: 'icon', props: { name: 'arrow-right' } }],
            },
            {
              name: 'icons',
              type: 'container',
              children: [
                { type: 'icon', props: { name: 'arrow-right' } },
                { type: 'icon', props: { name: 'check' } },
                { type: 'icon', props: { name: 'user' } },
                { type: 'icon', props: { name: 'star' } },
                { type: 'icon', props: { name: 'heart' } },
              ],
            },
          ],
          pages: [
            {
              name: 'test',
              path: '/',
              meta: { lang: 'en-US', title: 'Test' },
              components: [
                { component: 'my-component-name', vars: {} },
                { component: 'test-component', vars: { myVariable123: 'Hello' } },
                { component: 'welcome', vars: { siteName: 'My Site' } },
                { component: 'icon-component', vars: {} },
                { component: 'icons', vars: {} },
              ],
            },
          ],
        })
        await page.goto('/')
      })

      await test.step('APP-PAGES-DEFINITIONS-002: Validate as kebabCase pattern', async () => {
        await expect(page.locator('[data-testid="component-my-component-name"]')).toBeVisible()
      })

      await test.step('APP-PAGES-DEFINITIONS-003: Validate as variableName pattern', async () => {
        await expect(page.locator('[data-testid="component-test-component"]')).toHaveText('Hello')
      })

      await test.step('APP-PAGES-DEFINITIONS-004: Validate as variableReference pattern', async () => {
        await expect(page.locator('[data-testid="component-welcome"]')).toHaveText(
          'Welcome to My Site'
        )
      })

      await test.step('APP-PAGES-DEFINITIONS-010: Validate as iconName enum', async () => {
        await expect(page.locator('[data-testid="icon-arrow-right"]').first()).toBeVisible()
      })

      await test.step('APP-PAGES-DEFINITIONS-012: Provide comprehensive icon set', async () => {
        await expect(page.locator('[data-testid="icon-arrow-right"]').first()).toBeVisible()
        await expect(page.locator('[data-testid="icon-check"]')).toBeVisible()
        await expect(page.locator('[data-testid="icon-user"]')).toBeVisible()
        await expect(page.locator('[data-testid="icon-star"]')).toBeVisible()
        await expect(page.locator('[data-testid="icon-heart"]')).toBeVisible()
      })

      // =========================================================================
      // GROUP 2: Definitions — meta + sections page-level config
      // Covers DEFINITIONS-001, 005, 006, 007, 008, 009, 011
      // =========================================================================
      await test.step('Setup: Restart server with page-level meta/sections', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          design: { colors: { custom: '#FF5733' } },
          pages: [
            {
              name: 'hello',
              path: '/',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test page',
                openGraph: { image: 'https://example.com/image.jpg' },
              },
              components: [
                { type: 'image', props: { src: './public/logo.svg', alt: 'Logo' } },
                { type: 'link', props: { href: 'mailto:user@example.com' }, children: ['Contact'] },
                { type: 'container', props: { className: 'bg-custom' }, children: ['Test'] },
                {
                  type: 'container',
                  props: { className: 'text-center bg-blue-500 p-4' },
                  children: ['Content'],
                },
                {
                  type: 'image',
                  props: { src: '/image.jpg', width: 800, height: 600 },
                },
              ],
            },
          ],
        })
        await page.goto('/')
      })

      await test.step('APP-PAGES-DEFINITIONS-001: Validate as nonEmptyString', async () => {
        await expect(page.locator('[data-testid="page-hello"]')).toBeVisible()
      })

      await test.step('APP-PAGES-DEFINITIONS-005: Validate as hexColor pattern', async () => {
        const element = page.locator('div.bg-custom')
        await expectTokenValue(element, ['--color-custom'], '#FF5733')
        await expectTokenBound(element, 'background-color', ['--color-custom'])
      })

      await test.step('APP-PAGES-DEFINITIONS-006: Validate as url with http/https protocol', async () => {
        await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
          'content',
          'https://example.com/image.jpg'
        )
      })

      await test.step('APP-PAGES-DEFINITIONS-007: Validate as relativePath pattern', async () => {
        await expect(page.locator('img[src="./public/logo.svg"]')).toBeVisible()
      })

      await test.step('APP-PAGES-DEFINITIONS-008: Validate as emailAddress format', async () => {
        await expect(page.locator('a[href="mailto:user@example.com"]')).toBeVisible()
      })

      await test.step('APP-PAGES-DEFINITIONS-009: Validate as className', async () => {
        const element = page.locator('div.text-center')
        await expect(element).toHaveClass(/text-center/)
        await expect(element).toHaveClass(/bg-blue-500/)
        await expect(element).toHaveClass(/p-4/)
      })

      await test.step('APP-PAGES-DEFINITIONS-011: Validate as dimensions object', async () => {
        const img = page.locator('img[src="/image.jpg"]')
        await expect(img).toHaveAttribute('width', '800')
        await expect(img).toHaveAttribute('height', '600')
      })

      // =========================================================================
      // GROUP 3: Variable references — page-level vars
      // Each VARREF spec uses page-level `vars`. They use the same `data-testid`
      // selector, so they need separate server restarts to avoid content
      // assertion collisions.
      // =========================================================================
      await test.step('Setup: start one app holding a page per variable-reference criterion', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          design: { colors: { brand: '#0f766e' } },
          pages: [
            {
              name: 'varref-018',
              path: '/varref-018',
              components: [
                {
                  type: 'text',
                  props: {
                    'data-testid': 'brand-notice',
                    'data-tone': '$design.colors.brand',
                    style: { color: '$design.colors.brand' },
                  },
                  content: 'Flag colour $design.colors.brand',
                },
                { type: 'text', props: { 'data-testid': 'plain-notice' }, content: 'Berth B12' },
              ],
            },
            {
              name: 'varref-001',
              path: '/varref-001',
              vars: { color: 'blue' },
              components: [
                {
                  type: 'text',
                  props: { 'data-testid': 'text' },
                  content: '$color',
                },
              ],
            },
            {
              name: 'varref-002',
              path: '/varref-002',
              vars: { primaryText: 'Welcome to our site' },
              components: [
                {
                  type: 'text',
                  props: { 'data-testid': 'text' },
                  content: '$primaryText',
                },
              ],
            },
            {
              name: 'varref-003',
              path: '/varref-003',
              vars: { siteName: 'Sovrium' },
              components: [
                {
                  type: 'text',
                  props: { 'data-testid': 'text' },
                  content: '$siteName is the best',
                },
              ],
            },
            {
              name: 'varref-004',
              path: '/varref-004',
              vars: { siteName: 'Sovrium' },
              components: [
                {
                  type: 'text',
                  props: { 'data-testid': 'text' },
                  content: 'Welcome to $siteName today',
                },
              ],
            },
            {
              name: 'varref-005',
              path: '/varref-005',
              vars: { primaryColor: 'blue' },
              components: [
                {
                  type: 'text',
                  props: { 'data-testid': 'text' },
                  content: 'The color is $primaryColor',
                },
              ],
            },
            {
              name: 'varref-006',
              path: '/varref-006',
              vars: { productName: 'Pro Plan', price: '$29.99' },
              components: [
                {
                  type: 'text',
                  props: { 'data-testid': 'text' },
                  content: 'The $productName costs $price',
                },
              ],
            },
            {
              name: 'varref-007',
              path: '/varref-007',
              vars: { color1: 'red', size2x: 'large' },
              components: [
                {
                  type: 'text',
                  props: { 'data-testid': 'text' },
                  content: 'Color: $color1, Size: $size2x',
                },
              ],
            },
            {
              name: 'varref-008',
              path: '/varref-008',
              vars: { icon: 'fa-home', size: 'lg' },
              components: [
                {
                  type: 'icon',
                  props: { className: '$icon-$size' },
                },
              ],
            },
          ],
        })
      })

      await test.step('APP-PAGES-VARREF-001: Validate variable syntax', async () => {
        await page.goto('/varref-001')
        await expect(page.locator('[data-testid="text"]')).toHaveText('blue')
      })

      await test.step('APP-PAGES-VARREF-002: Accept camelCase variable names', async () => {
        await page.goto('/varref-002')
        await expect(page.locator('[data-testid="text"]')).toHaveText('Welcome to our site')
      })

      await test.step('APP-PAGES-VARREF-003: Accept variable at start of string', async () => {
        await page.goto('/varref-003')
        await expect(page.locator('[data-testid="text"]')).toHaveText('Sovrium is the best')
      })

      await test.step('APP-PAGES-VARREF-004: Accept variable in middle of string', async () => {
        await page.goto('/varref-004')
        await expect(page.locator('[data-testid="text"]')).toHaveText('Welcome to Sovrium today')
      })

      await test.step('APP-PAGES-VARREF-005: Accept variable at end of string', async () => {
        await page.goto('/varref-005')
        await expect(page.locator('[data-testid="text"]')).toHaveText('The color is blue')
      })

      await test.step('APP-PAGES-VARREF-006: Accept multiple $variable references', async () => {
        await page.goto('/varref-006')
        await expect(page.locator('[data-testid="text"]')).toHaveText('The Pro Plan costs $29.99')
      })

      await test.step('APP-PAGES-VARREF-007: Accept alphanumeric variable names', async () => {
        await page.goto('/varref-007')
        await expect(page.locator('[data-testid="text"]')).toHaveText('Color: red, Size: large')
      })

      await test.step('APP-PAGES-VARREF-008: Support variable composition patterns', async () => {
        await page.goto('/varref-008')
        await expect(page.locator('[data-testid="icon"]')).toHaveClass(/fa-home-lg/)
      })

      await test.step('APP-PAGES-VARREF-018: a design colour reference in a prop, a style value and a text is filled with the colour', async () => {
        await page.goto('/varref-018')
        const notice = page.getByTestId('brand-notice')
        await expect(page.getByTestId('plain-notice')).toHaveText('Berth B12')
        await expect(notice).toHaveAttribute('data-tone', '#0f766e')
        await expect(notice).toHaveCSS('color', 'rgb(15, 118, 110)')
        await expect(notice).toHaveText('Flag colour #0f766e')
        const html = await (await page.request.get('/varref-018')).text()
        expect(html).not.toContain('$design.')
      })

      await test.step('APP-PAGES-VARREF-019: a design colour reference naming an undeclared colour is refused, and validates once declared', async () => {
        const undeclared = {
          ...harbourNoticeApp('harbour-mist'),
          design: { colors: { brand: '#0f766e' } },
        }
        const refusal =
          'pages[0].components[0].props.style.color reads $design.colors.harbour-mist, a colour design.colors does not declare. Declare "harbour-mist" under design.colors, or name a colour it declares.'
        const refused = await validateConfig(undeclared)
        expect(refused.exitCode, refused.stderr).toBe(1)
        expect(refused.stderr).toContain(refusal)
        expect(refused.stderr).not.toMatch(/Warning:.*harbour-mist/)
        await expect(startServerWithSchema(undeclared)).rejects.toThrow(refusal)
        const declared = await validateConfig(harbourNoticeApp('harbour-mist'))
        expect(declared.exitCode, declared.stderr).toBe(0)
        expect(declared.stderr).not.toContain('harbour-mist')
      })

      await test.step('Setup: start one app holding every escape criterion, its account page behind sign-in', async () => {
        await resetPublicSchema()
        await startServerWithSchema(ESCAPE_REGRESSION_APP)
      })

      await test.step('APP-PAGES-VARREF-009: a backslash before a token prints the bare token as text, once, for every root an anonymous page reads, beside the same tokens filled', async () => {
        // GIVEN: the slip page of the shared escape app
        // WHEN: the page is opened with a query parameter set
        await page.goto('/slips/slip-9?q=findme')

        // THEN: every escaped token prints as written, without its backslash
        for (const [testid, token] of Object.entries(ESCAPED_TOKENS)) {
          // soft, so a failure names every root that does not honour the escape
          await expect.soft(page.getByTestId(testid), testid).toHaveText(`Escaped ${token}`)
        }

        // AND: none of them was filled, so neither the query value nor the slip leaks
        const body = await page.locator('body').innerText()
        expect(body).not.toContain('findme')
        expect(body).not.toContain('\\')

        // AND: the same tokens unescaped still fill (the control: the escape is what differs)
        await expect(page.getByTestId('live-app')).toHaveText('Live harbour-studio')
        await expect(page.getByTestId('live-param')).toHaveText('Live slip-9')
        await expect(page.getByTestId('live-var')).toHaveText('Live B12')
        await expect(page.getByTestId('live-t')).toHaveText('Hello sailor')
      })

      await test.step('APP-PAGES-VARREF-010: a backslash before a token prints the bare token in an attribute, an image alternative text and an accessible label', async () => {
        // GIVEN: escaped tokens in a data attribute, a title, an aria-label and an image alt

        // WHEN: the page is opened with a query parameter set
        await page.goto('/slips/slip-9?q=findme')

        // THEN: each attribute holds the bare token, as written, without its backslash
        const card = page.getByTestId('attrs')
        await expect(card).toHaveAttribute('data-template', '$app.name')
        await expect(card).toHaveAttribute('title', 'Slip $param.slip')
        await expect(card).toHaveAttribute('aria-label', 'Berth $berth')
        await expect(page.getByTestId('quay')).toHaveAttribute(
          'alt',
          'The quay of $app.name at $query.q'
        )
      })

      await test.step('APP-PAGES-VARREF-012: a backslash before a token prints the bare token inside a template, in its own text, an input value and a slot, and is never filled afterwards', async () => {
        // GIVEN: a status template declaring a `label` input and a `note` slot, whose own
        // text escapes `$label`, placed with a value and a slot child that escape app tokens

        // WHEN: the page is opened
        await page.goto('/slips')

        // THEN: the template's escaped placeholder prints as written beside the filled one,
        // and the escaped token inside the input value prints as written too: the template
        // pass drops the backslash once, and no later pass fills what it printed
        await expect(page.getByTestId('own')).toHaveText(
          'Write $label for the status, here Paid to $app.name'
        )

        // AND: the slot child, read in the page's scope, prints its escaped token as written
        await expect(page.getByTestId('note')).toHaveText('Fees go to $app.name')
      })

      await test.step('APP-PAGES-VARREF-013: only the one backslash directly before a token is consumed, and a backslash or a dollar that starts no token prints as written', async () => {
        // GIVEN: texts holding two backslashes before a token, a path with backslashes,
        // and dollars that start no name

        // WHEN: the page is opened
        await page.goto('/notes')

        // THEN: of two backslashes, the one before the token is consumed and the other prints;
        // the token itself is never filled
        await expect(page.getByTestId('double')).toHaveText('Write \\$app.name')

        // AND: a backslash before anything but a token prints as written
        await expect(page.getByTestId('path')).toHaveText('Saved in C:\\Harbour\\notes')
        await expect(page.getByTestId('price')).toHaveText('A berth costs 5$ a night, \\$5 a week')
      })

      await test.step('APP-PAGES-VARREF-017: a route value in the page title is shown as the plain words, without escape entities', async () => {
        // GIVEN: the tag page of the shared escape app, whose title names the route segment
        // WHEN: a visitor opens it with a segment that is itself an image tag
        await page.goto(HOSTILE_PATH)

        // THEN: the browser tab reads the segment as typed, neither as a tag nor as entities
        await expect(page).toHaveTitle(`Posts tagged ${HOSTILE_SLUG}`)
        await expect(page.locator('head img')).toHaveCount(0)
      })

      await test.step('APP-PAGES-VARREF-014: a route value inside HTML content is shown as text, never as markup', async () => {
        // GIVEN: the tag page of the shared escape app, whose heading block is written as
        // HTML and names the route segment
        const dialogs: string[] = []
        page.on('dialog', async (dialog) => {
          dialogs.push(dialog.message())
          await dialog.dismiss()
        })

        // WHEN: a visitor opens the tag page with a segment that is itself an image tag
        await page.goto(HOSTILE_PATH)

        // THEN: the heading shows the segment as the words the visitor typed
        await expect(page.getByRole('heading', { level: 1 })).toHaveText(
          `Posts tagged ${HOSTILE_SLUG}`
        )

        // AND: no element was made from it, so its handler never ran
        await expect(page.getByTestId('heading').locator('img')).toHaveCount(0)
        expect(dialogs).toEqual([])

        // AND: the served page carries the segment escaped, not as a tag
        const html = await (await request.get(HOSTILE_PATH)).text()
        expect(html).toContain('Posts tagged &lt;img src=x onerror=alert(1)&gt;')
        expect(html).not.toContain('<img src=x onerror=alert(1)>')

        // AND: a harmless segment still fills the same heading (the control)
        await page.goto('/tags/sailing')
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Posts tagged sailing')
      })

      await test.step('APP-PAGES-VARREF-015: a query value inside HTML content is shown as text, never as markup', async () => {
        // GIVEN: the tickets page of the shared escape app, opening a `status` query input
        // whose allowed values include a bracketed placeholder, and an HTML summary naming it

        // WHEN: the page is opened with the bracketed value selected
        await page.goto('/tickets?status=%3Cunassigned%3E')

        // THEN: the summary shows the value as written, brackets included
        await expect(page.getByTestId('summary')).toHaveText('Showing tickets: <unassigned>')

        // AND: the served page carries it escaped, so the browser made no element of it
        const html = await (await request.get('/tickets?status=%3Cunassigned%3E')).text()
        expect(html).toContain('Showing tickets: &lt;unassigned&gt;')
        await expect(page.getByTestId('summary').locator('unassigned')).toHaveCount(0)

        // AND: a plain value still fills the same summary (the control)
        await page.goto('/tickets?status=closed')
        await expect(page.getByTestId('summary')).toHaveText('Showing tickets: closed')
      })

      await test.step('APP-PAGES-VARREF-016: a route value inside HTML content of a tab panel is shown as text, never as markup', async () => {
        // GIVEN: the tag page of the shared escape app, with two tabs, the default panel
        // holding an HTML heading that names the route segment
        const dialogs: string[] = []
        page.on('dialog', async (dialog) => {
          dialogs.push(dialog.message())
          await dialog.dismiss()
        })

        // WHEN: a visitor opens the tag page with a segment that is itself an image tag
        await page.goto(HOSTILE_PATH)

        // THEN: the panel's heading shows the segment as the words the visitor typed
        const panel = page.getByRole('tabpanel', { name: 'Posts' })
        await expect(panel.getByRole('heading', { level: 2 })).toHaveText(
          `Posts tagged ${HOSTILE_SLUG}`
        )

        // AND: no element was made from it, so its handler never ran
        await expect(panel.locator('img')).toHaveCount(0)
        expect(dialogs).toEqual([])
      })

      await test.step('APP-PAGES-VARREF-011: a backslash before a token of the signed-in user, their account or their session prints the bare token, never the user', async () => {
        // GIVEN: an account page, behind sign-in, that documents the user tokens
        await createAuthenticatedUser({ email: 'ines.marin@harbour.example', name: 'Inès Marin' })

        // WHEN: the signed-in user opens the page
        await page.goto('/account')

        // THEN: each token prints as written, without its backslash
        await expect(page.getByTestId('current-user')).toHaveText('Escaped $currentUser.email')
        await expect(page.getByTestId('user')).toHaveText('Escaped $user.name')
        await expect(page.getByTestId('session')).toHaveText('Escaped $session.expiresAt')

        // AND: nothing of the user reaches the page through them
        const body = await page.locator('body').innerText()
        expect(body).not.toContain('ines.marin@harbour.example')
        expect(body).not.toContain('Inès Marin')
      })
    }
  )
})
