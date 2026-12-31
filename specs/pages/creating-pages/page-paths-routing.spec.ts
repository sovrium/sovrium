/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { expectTokenBound, isTokenBound } from '@/specs/fixtures/token-contract'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/** Colour roles: the `--color-*` theme variable first, the shadcn variable as fallback. */
const BACKGROUND = ['--color-background', '--background'] as const
const FOREGROUND = ['--color-foreground', '--foreground'] as const
const MUTED_FOREGROUND = ['--color-muted-foreground', '--muted-foreground'] as const
const PRIMARY = ['--color-primary', '--primary'] as const

/**
 * Some `<div>` wrapping `content` paints the background role. A `div` (never
 * `body`), so a body-level base style cannot satisfy it on the page's behalf.
 */
async function expectSomeWrapperPaintsBackground(page: Page, content: Locator): Promise<void> {
  await expect
    .poll(async () => {
      for (const wrapper of await page.locator('div').filter({ has: content }).all()) {
        if (await isTokenBound(wrapper, 'background-color', BACKGROUND)) return true
      }
      return false
    })
    .toBe(true)
}

/**
 * Write a project (relative path → YAML text, `app.yaml` included) under a
 * fresh temp directory and run `sovrium validate` on its `app.yaml`, the way
 * a developer checks a configuration before starting it.
 */
async function validateProject(
  files: Readonly<Record<string, string>>
): Promise<{ readonly stdout: string; readonly stderr: string; readonly exitCode: number | null }> {
  const root = await mkdtemp(join(tmpdir(), 'sovrium-page-paths-'))
  try {
    for (const [path, text] of Object.entries(files)) {
      await mkdir(dirname(join(root, path)), { recursive: true })
      await writeFile(join(root, path), text)
    }
    return await captureCliCommand('validate', [join(root, 'app.yaml')])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

/** A bakery site's page, as one line of a YAML `pages` list. */
const bakeryPage = (name: string, path: string, heading: string): string =>
  `  - { name: ${name}, path: '${path}', components: [{ type: text, element: h1, content: '${heading}' }] }`

/**
 * E2E Tests for Page Paths (Routing)
 *
 * Source: docs/user-stories/as-developer/pages/creating-pages.md
 * User Story: US-PAGES-CREATING-PAGES-004
 *
 * Test Organization:
 * 1. @spec tests - 20 tests covering individual acceptance criteria
 * 2. @regression test - the shipped-routing workflow across all 20
 *
 * Scope is path DECLARATION: which page a declared `path` resolves to, and what
 * the engine serves when none is declared (default home, 404, 500). The
 * canonical SPELLING of a URL — trailing-slash normalization, DEC-079 — lives in
 * specs/pages/creating-pages/trailing-slash-normalization.spec.ts.
 */

/** One page of the directory, told by its heading. */
const directoryPage = (name: string, path: string, title: string) => ({
  name,
  path,
  meta: { lang: 'en-US', title },
  components: [{ type: 'text' as const, element: 'h1' as const, content: title }],
})

/** A directory whose paths with a parameter are declared before those written out (-036). */
const directoryApp = {
  name: 'people-directory',
  pages: [
    directoryPage('help', '/people/help/:topic*', 'Help'),
    directoryPage('person', '/people/:id', 'One person'),
    directoryPage('person-tab', '/people/:id/history', 'History of a person'),
    directoryPage('to-review', '/people/to-review', 'People to review'),
    directoryPage('review-step', '/people/to-review/:step', 'A step of the review'),
    directoryPage('help-contact', '/people/help/contact', 'Write to us'),
  ],
}

/** The body of APP-PAGES-PATH-036, walked by its @spec and the regression. */
const expectDirectoryPagesAnswer = async (page: Page): Promise<void> => {
  const heading = page.getByRole('heading', { level: 1 })
  for (const [address, title] of [
    ['/people/to-review', 'People to review'],
    ['/people/42', 'One person'],
    ['/people/42/history', 'History of a person'],
    // Written out further to the left wins: `to-review` comes before `history`
    ['/people/to-review/history', 'A step of the review'],
    ['/people/help/contact', 'Write to us'],
    ['/people/help/passwords/reset', 'Help'],
  ] as const) {
    await page.goto(address)
    await expect(heading, address).toHaveText(title)
  }
}

test.describe('US-PAGES-CREATING-PAGES-004: Page Paths (Routing)', () => {
  // ─── Sub-story: US-PAGES-CREATING-PAGES-004: Page Paths (Routing) ────────────────────────────────────────────

  // ============================================================================
  // SPECIFICATION TESTS (@spec)
  // One test per spec in schema - defines EXHAUSTIVE acceptance criteria
  // ============================================================================

  test(
    'APP-PAGES-PATH-001: should validate as homepage path',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a root path
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          { name: 'Home', path: '/', meta: { lang: 'en-US', title: 'Home' }, components: [] },
        ],
      })

      // WHEN: value is '/'
      await page.goto('/')

      // THEN: it should validate as homepage path
      await expect(page).toHaveURL('/')
      await expect(page.locator('[data-testid="page-home"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-PATH-002: should follow shared path pattern from common definitions',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a path referencing common definition
      // WHEN: schema uses $ref to definitions.schema.json#/definitions/path
      // THEN: it should follow shared path pattern from common definitions
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'About',
            path: '/about',
            meta: { lang: 'en-US', title: 'About' },
            components: [],
          },
        ],
      })
      // WHEN: user navigates to the page
      await page.goto('/about')
      // THEN: assertion
      await expect(page).toHaveURL('/about')
    }
  )

  test(
    'APP-PAGES-PATH-003: should accept paths with leading slash',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a single-level path
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'About',
            path: '/about',
            meta: { lang: 'en-US', title: 'About' },
            components: [],
          },
          {
            name: 'Pricing',
            path: '/pricing',
            meta: { lang: 'en-US', title: 'Pricing' },
            components: [],
          },
          {
            name: 'Contact',
            path: '/contact',
            meta: { lang: 'en-US', title: 'Contact' },
            components: [],
          },
        ],
      })

      // WHEN: value is '/about' or '/pricing'
      await page.goto('/about')
      // THEN: assertion
      await expect(page).toHaveURL('/about')
      // WHEN: user navigates to the page
      await page.goto('/pricing')
      // THEN: assertion
      await expect(page).toHaveURL('/pricing')

      // THEN: it should accept paths with leading slash
    }
  )

  test(
    'APP-PAGES-PATH-004: should accept multi-level URL paths',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a nested path
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Pricing',
            path: '/products/pricing',
            meta: { lang: 'en-US', title: 'Pricing' },
            components: [],
          },
          {
            name: 'Article',
            path: '/blog/article',
            meta: { lang: 'en-US', title: 'Article' },
            components: [],
          },
        ],
      })

      // WHEN: value is '/products/pricing' or '/blog/article'
      await page.goto('/products/pricing')
      // THEN: assertion
      await expect(page).toHaveURL('/products/pricing')
      // WHEN: user navigates to the page
      await page.goto('/blog/article')
      // THEN: assertion
      await expect(page).toHaveURL('/blog/article')

      // THEN: it should accept multi-level URL paths
    }
  )

  test(
    'APP-PAGES-PATH-005: should accept kebab-case URL segments',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a path with kebab-case segments
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Team',
            path: '/our-team',
            meta: { lang: 'en-US', title: 'Our Team' },
            components: [],
          },
          {
            name: 'Contact',
            path: '/contact-us',
            meta: { lang: 'en-US', title: 'Contact Us' },
            components: [],
          },
        ],
      })

      // WHEN: value is '/our-team' or '/contact-us'
      await page.goto('/our-team')
      // THEN: assertion
      await expect(page).toHaveURL('/our-team')
      // WHEN: user navigates to the page
      await page.goto('/contact-us')
      // THEN: assertion
      await expect(page).toHaveURL('/contact-us')

      // THEN: it should accept kebab-case URL segments
    }
  )

  test(
    'APP-PAGES-PATH-006: should provide examples for typical URL patterns',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: common website paths (/, /about, /pricing, /contact)
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          { name: 'Home', path: '/', meta: { lang: 'en-US', title: 'Home' }, components: [] },
          {
            name: 'About',
            path: '/about',
            meta: { lang: 'en-US', title: 'About' },
            components: [],
          },
          {
            name: 'Pricing',
            path: '/pricing',
            meta: { lang: 'en-US', title: 'Pricing' },
            components: [],
          },
          {
            name: 'Contact',
            path: '/contact',
            meta: { lang: 'en-US', title: 'Contact' },
            components: [],
          },
        ],
      })

      // WHEN: standard website pages are defined
      await page.goto('/')
      // THEN: assertion
      await expect(page).toHaveURL('/')
      // WHEN: user navigates to the page
      await page.goto('/about')
      // THEN: assertion
      await expect(page).toHaveURL('/about')

      // THEN: it should provide examples for typical URL patterns
    }
  )

  test(
    'APP-PAGES-PATH-007: should fail validation (path is required)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: path as required field
      // WHEN: page is created without path
      // THEN: it should fail validation (path is required)
      // Note: This test validates build-time schema validation
      await expect(async () => {
        await startServerWithSchema({
          name: 'test-app',
          // @ts-expect-error — testing invalid schema (missing required path)
          pages: [{ name: 'About', meta: { lang: 'en-US', title: 'About' }, components: [] }],
        })
      }).rejects.toThrow()
    }
  )

  test(
    'APP-PAGES-PATH-008: should ensure unique routing for all pages',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: paths across multiple pages
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          { name: 'Home', path: '/', meta: { lang: 'en-US', title: 'Home' }, components: [] },
          {
            name: 'About',
            path: '/about',
            meta: { lang: 'en-US', title: 'About' },
            components: [],
          },
          {
            name: 'Pricing',
            path: '/pricing',
            meta: { lang: 'en-US', title: 'Pricing' },
            components: [],
          },
          {
            name: 'Contact',
            path: '/contact',
            meta: { lang: 'en-US', title: 'Contact' },
            components: [],
          },
        ],
      })

      // WHEN: each page has unique path
      await page.goto('/')
      // THEN: assertion
      await expect(page.locator('[data-testid="page-home"]')).toBeVisible()
      // WHEN: user navigates to the page
      await page.goto('/about')
      // THEN: assertion
      await expect(page.locator('[data-testid="page-about"]')).toBeVisible()

      // THEN: it should ensure unique routing for all pages
    }
  )

  test(
    'APP-PAGES-PATH-009: should map URL to page configuration for rendering',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: path determining page accessibility
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Pricing',
            path: '/pricing',
            meta: { lang: 'en-US', title: 'Pricing Plans' },
            components: [],
          },
        ],
      })

      // WHEN: user navigates to path in browser
      await page.goto('/pricing')

      // THEN: it should map URL to page configuration for rendering
      await expect(page).toHaveURL('/pricing')
      await expect(page).toHaveTitle('Pricing Plans')
      await expect(page.locator('[data-testid="page-pricing"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-PATH-010: should support dynamic route parameters (if applicable)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: path with dynamic segments
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Blog Post',
            path: '/blog/:slug',
            meta: { lang: 'en-US', title: 'Blog' },
            components: [],
          },
          {
            name: 'Product',
            path: '/products/:id',
            meta: { lang: 'en-US', title: 'Product' },
            components: [],
          },
        ],
      })

      // WHEN: value is '/blog/:slug' or '/products/:id'
      await page.goto('/blog/hello-world')
      // THEN: assertion
      await expect(page).toHaveURL('/blog/hello-world')
      await expect(page.locator('[data-slug="hello-world"]')).toBeVisible()

      // WHEN: user navigates to the page
      await page.goto('/products/123')
      // THEN: assertion
      await expect(page).toHaveURL('/products/123')
      await expect(page.locator('[data-product-id="123"]')).toBeVisible()

      // THEN: it should support dynamic route parameters (if applicable)
    }
  )

  test(
    'APP-PAGES-PATH-011: DefaultHomePage displays app name, version, description (NO components)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: app with NO pages array
      await startServerWithSchema({
        name: 'my-app',
        version: '1.0.0',
        description: 'My app description',
        components: [
          {
            name: 'hero',
            type: 'container',
            children: [{ type: 'text', element: 'h1', content: 'Hero Component' }],
          },
        ],
      })

      // WHEN: user navigates to '/'
      await page.goto('/')

      // THEN: DefaultHomePage displays app name, version, description (NO components)
      await expect(page.locator('[data-testid="app-name-heading"]')).toHaveText('my-app')
      await expect(page.locator('[data-testid="app-version-badge"]')).toHaveText('1.0.0')
      await expect(page.locator('[data-testid="app-description"]')).toHaveText('My app description')

      // CRITICAL: Components should NOT be rendered
      // THEN: assertion
      await expect(page.locator('[data-component="hero"]')).toBeHidden()
    }
  )

  test(
    'APP-PAGES-PATH-012: DefaultHomePage displays when pages exist but no "/" path',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: app with pages=[{path: '/about'}] (no '/' page)
      await startServerWithSchema({
        name: 'my-app',
        pages: [
          {
            name: 'about',
            path: '/about',
            meta: { lang: 'en-US', title: 'About Us', description: 'About page' },
            components: [
              {
                type: 'container',
                children: [{ type: 'text', element: 'h1', content: 'About Us' }],
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to '/'
      await page.goto('/')

      // THEN: DefaultHomePage displays (fallback behavior)
      await expect(page.locator('[data-testid="app-name-heading"]')).toHaveText('my-app')

      // Verify /about route works
      // WHEN: user navigates to the page
      await page.goto('/about')
      // THEN: assertion
      await expect(page).toHaveTitle('About Us')
      await expect(page.locator('h1')).toHaveText('About Us')
    }
  )

  test(
    'APP-PAGES-PATH-013: Custom page renders when "/" path exists',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: app with pages=[{path: '/', components: [...]}]
      await startServerWithSchema({
        name: 'my-app',
        pages: [
          {
            name: 'custom_home',
            path: '/',
            meta: { lang: 'en-US', title: 'Custom Home', description: 'Custom home page' },
            components: [
              {
                type: 'container',
                element: 'section',
                props: { id: 'hero' },
                children: [{ type: 'text', element: 'h1', content: 'Custom Homepage' }],
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to '/'
      await page.goto('/')

      // THEN: custom page renders (NOT DefaultHomePage)
      await expect(page).toHaveTitle('Custom Home')
      await expect(page.locator('[data-testid="page-custom-home"]')).toBeVisible()
      await expect(page.locator('section#hero h1')).toHaveText('Custom Homepage')

      // Verify DefaultHomePage is NOT rendered
      // THEN: assertion
      await expect(page.locator('[data-testid="app-name-heading"]')).toBeHidden()
    }
  )

  test(
    'APP-PAGES-PATH-014: DefaultHomePage does NOT render components',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: app with components=[...] and NO '/' page
      await startServerWithSchema({
        name: 'my-app',
        version: '1.0.0',
        description: 'App with components',
        components: [
          {
            name: 'hero',
            type: 'container',
            children: [{ type: 'text', element: 'h1', content: 'Hero Component' }],
          },
          {
            name: 'cta',
            type: 'container',
            children: [{ type: 'button', content: 'CTA Button' }],
          },
        ],
      })

      // WHEN: DefaultHomePage is rendered
      await page.goto('/')

      // THEN: components are NOT rendered (only name/version/description shown)
      await expect(page.locator('[data-testid="app-name-heading"]')).toHaveText('my-app')
      await expect(page.locator('[data-testid="app-version-badge"]')).toHaveText('1.0.0')
      await expect(page.locator('[data-testid="app-description"]')).toHaveText(
        'App with components'
      )

      // CRITICAL: Verify components are NOT rendered
      // THEN: assertion
      await expect(page.locator('[data-component="hero"]')).toBeHidden()
      await expect(page.locator('[data-component="cta"]')).toBeHidden()
      await expect(page.locator('h1').filter({ hasText: 'Hero Component' })).toBeHidden()
      await expect(page.locator('button').filter({ hasText: 'CTA Button' })).toBeHidden()
    }
  )

  test(
    'APP-PAGES-PATH-015: Custom "/" page renders components from sections',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: app with pages=[{path: '/', components: [{component: 'hero'}]}]
      await startServerWithSchema({
        name: 'my-app',
        components: [
          {
            name: 'hero',
            type: 'container',
            children: [{ type: 'text', element: 'h1', content: '$title' }],
          },
        ],
        pages: [
          {
            name: 'custom_home',
            path: '/',
            meta: { lang: 'en-US', title: 'Home', description: 'Home page' },
            components: [{ component: 'hero', vars: { title: 'Welcome Home' } }],
          },
        ],
      })

      // WHEN: user navigates to '/'
      await page.goto('/')

      // THEN: custom page renders components from sections
      await expect(page).toHaveTitle('Home')
      await expect(page.locator('[data-testid="page-custom-home"]')).toBeVisible()
      await expect(page.locator('h1')).toHaveText('Welcome Home')

      // Verify DefaultHomePage is NOT rendered
      // THEN: assertion
      await expect(page.locator('[data-testid="app-name-heading"]')).toBeHidden()

      // Verify component rendered via sections (NOT from DefaultHomePage)
      // THEN: assertion
      await expect(page.locator('[data-component="hero"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-PATH-016: Custom 404 page renders when user defines page at /404 path',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: app with custom 404 page at path '/404'
      await startServerWithSchema({
        name: 'my-app',
        pages: [
          { name: 'Home', path: '/', meta: { lang: 'en-US', title: 'Home' }, components: [] },
          {
            name: 'Custom404',
            path: '/404',
            meta: { lang: 'en-US', title: 'Custom Not Found' },
            components: [
              {
                type: 'container',
                children: [{ type: 'text', element: 'h1', content: 'Custom 404 Page' }],
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to non-existent page
      await page.goto('/nonexistent')

      // THEN: custom 404 page renders (NOT default NotFoundPage)
      await expect(page).toHaveTitle('Custom Not Found')
      await expect(page.locator('h1')).toHaveText('Custom 404 Page')
    }
  )

  test(
    'APP-PAGES-PATH-017: Default NotFoundPage renders when no custom 404 page exists',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: app WITHOUT custom 404 page
      await startServerWithSchema({
        name: 'my-app',
        pages: [
          { name: 'Home', path: '/', meta: { lang: 'en-US', title: 'Home' }, components: [] },
        ],
      })

      // WHEN: user navigates to non-existent page
      await page.goto('/nonexistent')

      // THEN: default NotFoundPage renders
      await expect(page).toHaveTitle('404 - Not Found')
      await expect(page.locator('h1')).toHaveText('404')
    }
  )

  test(
    'APP-PAGES-PATH-018: Custom 500 page renders when user defines page at /500 path',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: app with custom 500 page at path '/500'
      await startServerWithSchema({
        name: 'my-app',
        pages: [
          { name: 'Home', path: '/', meta: { lang: 'en-US', title: 'Home' }, components: [] },
          {
            name: 'Custom500',
            path: '/500',
            meta: { lang: 'en-US', title: 'Custom Server Error' },
            components: [
              {
                type: 'container',
                children: [{ type: 'text', element: 'h1', content: 'Custom 500 Page' }],
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to custom error page directly (test endpoint)
      await page.goto('/500')

      // THEN: custom 500 page renders
      await expect(page).toHaveTitle('Custom Server Error')
      await expect(page.locator('h1')).toHaveText('Custom 500 Page')
    }
  )

  test(
    'APP-PAGES-PATH-019: Default ErrorPage renders when no custom 500 page exists',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: app WITHOUT custom 500 page
      await startServerWithSchema({
        name: 'my-app',
        pages: [
          { name: 'Home', path: '/', meta: { lang: 'en-US', title: 'Home' }, components: [] },
        ],
      })

      // WHEN: server error occurs (access test error endpoint in dev mode)
      await page.goto('/test/error')

      // THEN: default ErrorPage renders
      await expect(page).toHaveTitle('500 - Internal Server Error')
      await expect(page.locator('h1')).toHaveText('500')
    }
  )

  test(
    'APP-PAGES-PATH-020: Default NotFoundPage uses app theme tokens (not hard-coded gray/blue)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an app WITHOUT a custom 404 page (the default NotFoundPage renders)
      await startServerWithSchema({
        name: 'my-app',
        pages: [
          { name: 'Home', path: '/', meta: { lang: 'en-US', title: 'Home' }, components: [] },
        ],
      })

      // WHEN: the user hits a non-existent path so the default 404 page renders
      await page.goto('/nonexistent')
      await expect(page).toHaveTitle('404 - Not Found')

      // THEN: the default 404 page paints the app's theme roles, so it inherits
      // the app theme (and renders correctly in dark mode) instead of the
      // hard-coded gray/blue palette that ignores the theme. Token-contract
      // reads: each element paints the role, whatever utility spells it.
      const codeHeading = page.locator('h1')
      await expect(codeHeading).toHaveText('404')

      // Background: a wrapper around the page's content paints the background role.
      await expectSomeWrapperPaintsBackground(page, codeHeading)

      // "404" code heading: the foreground role.
      await expectTokenBound(codeHeading, 'color', FOREGROUND)

      // Message paragraph: the muted-foreground role.
      const message = page.getByText('Page not found', { exact: true })
      await expectTokenBound(message, 'color', MUTED_FOREGROUND)

      // "Go back home" link: the primary role.
      const homeLink = page.getByRole('link', { name: 'Go back home' })
      await expectTokenBound(homeLink, 'color', PRIMARY)
    }
  )

  test(
    'APP-PAGES-PATH-032: a declared "/" page that refuses to render is a 404, never the DefaultHomePage',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an app that DECLARES its homepage, and binds it to a record only
      // an admin may read — the shape of an operator dashboard's front page.
      // `/api/admin/attention` needs no seeding and refuses a visitor with no
      // session, so the binding is guaranteed to come back empty for one.
      const owner = { email: 'owner@example.com', password: 'OwnerPass123!', name: 'Shop Owner' }
      await startServerWithSchema(
        {
          name: 'northwind-backoffice',
          version: '3.2.0',
          description: 'Internal back office for the Northwind shop',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          pages: [
            {
              name: 'front-desk',
              path: '/',
              meta: { lang: 'en-US', title: 'Front desk', description: 'What needs attention' },
              dataSource: { system: { endpoint: '/api/admin/attention' } },
              components: [
                { type: 'text', element: 'h1', content: 'Front desk' },
                {
                  type: 'text',
                  props: { 'data-testid': 'failed-runs' },
                  content: 'Failed runs: $record.failedRuns',
                },
              ],
            },
            {
              name: 'opening-hours',
              path: '/hours',
              meta: { lang: 'en-US', title: 'Opening hours', description: 'When we are open' },
              components: [{ type: 'text', element: 'h1', content: 'Opening hours' }],
            },
          ],
        } as const,
        { adminBootstrap: owner }
      )

      // WHEN: a visitor with no session opens the homepage
      const response = await page.goto('/')

      // THEN: the declared page's own refusal stands. It is the SAME answer a
      // record-bound deep-dive gives (APP-PAGES-SYSTEM-RECORD-SSR-003): 404,
      // rendered by the ordinary not-found page.
      expect(response?.status()).toBe(404)
      await expect(page).toHaveTitle('404 - Not Found')

      // AND: the engine's placeholder homepage is NOT what the visitor gets.
      // DefaultHomePage exists for an app that declares no "/" at all
      // (`-011`, `-012`); this app declared one. Serving the placeholder here
      // turns a data failure into a 200 that prints the app's name, version and
      // description as if they were the homepage — a page that is not one.
      await expect(page.locator('[data-testid="app-name-heading"]')).toHaveCount(0)
      await expect(page.locator('[data-testid="app-version-badge"]')).toHaveCount(0)
      expect(await page.content()).not.toContain('Internal back office for the Northwind shop')

      // AND: the rest of the app is reachable, so the 404 is about this page's
      // record and not about the site being closed to anonymous callers.
      const hours = await page.goto('/hours')
      expect(hours?.status()).toBe(200)

      // AND (positive control): a caller who CAN read the record gets the
      // declared homepage — so the 404 above is the binding refusing, not the
      // page failing to exist.
      await signIn({ email: owner.email, password: owner.password })
      const signedIn = await page.goto('/')
      expect(signedIn?.status()).toBe(200)
      await expect(page.getByRole('heading', { level: 1, name: 'Front desk' })).toBeVisible()
      await expect(page.getByTestId('failed-runs')).toHaveText('Failed runs: 0')
    }
  )

  // ─── One address, one page (APP-PAGES-PATH-033..035) ─────────────────
  // The router serves `/menu` and `/menu/` at one address (trailing slash
  // ignored), so two pages declaring it leave one of them unreachable with
  // nothing said. `sovrium validate` is where the developer hears about it.

  test(
    'APP-PAGES-PATH-033: sovrium validate refuses two pages declaring the same path, naming both pages and the path, and passes a static path beside a dynamic one',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: a bakery site whose menu was declared twice, once by the
      // seasonal page copied from the original
      // WHEN: the developer runs sovrium validate on it
      const refused = await validateProject({
        'app.yaml': [
          'name: bakery-marceau',
          'pages:',
          bakeryPage('menu', '/menu', 'Our breads'),
          bakeryPage('seasonal-menu', '/menu', 'Autumn breads'),
          '',
        ].join('\n'),
      })

      // THEN: validation refuses it, naming both pages and the shared path
      expect(refused.exitCode, refused.stdout).toBe(1)
      expect(refused.stderr).toContain('Pages "menu" and "seasonal-menu" both claim /menu')

      // GIVEN (control): the same site with a static page beside a dynamic one
      // under it, and an unrelated page — no address is shared
      // WHEN: the developer validates that site
      const accepted = await validateProject({
        'app.yaml': [
          'name: bakery-marceau',
          'pages:',
          bakeryPage('menu', '/menu', 'Our breads'),
          bakeryPage('bread', '/menu/:slug', 'A bread'),
          bakeryPage('contact', '/contact', 'Find us'),
          '',
        ].join('\n'),
      })

      // THEN: it passes, unchanged
      expect(accepted.exitCode, accepted.stderr).toBe(0)
      expect(accepted.stdout).toContain('Valid configuration')
    }
  )

  test(
    'APP-PAGES-PATH-034: sovrium validate refuses a page at /menu beside a page at /menu/, since the router serves both at one address',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: one page written without a trailing slash and one written with it
      // WHEN: the developer runs sovrium validate on it
      const refused = await validateProject({
        'app.yaml': [
          'name: bakery-marceau',
          'pages:',
          bakeryPage('menu', '/menu', 'Our breads'),
          bakeryPage('menu-new', '/menu/', 'Our new breads'),
          '',
        ].join('\n'),
      })

      // THEN: validation refuses it the same way, naming both pages and the
      // one address they share, written without its trailing slash
      expect(refused.exitCode, refused.stdout).toBe(1)
      expect(refused.stderr).toContain('Pages "menu" and "menu-new" both claim /menu')
    }
  )

  test(
    'APP-PAGES-PATH-035: a duplicate path reached through a $ref page file is refused with a message naming that file',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: the menu page in app.yaml, and a second menu page kept in its
      // own file under pages/ and pulled in by $ref
      // WHEN: the developer runs sovrium validate on it
      const refused = await validateProject({
        'app.yaml': [
          'name: bakery-marceau',
          'pages:',
          bakeryPage('menu', '/menu', 'Our breads'),
          '  - $ref: ./pages/seasonal-menu.yaml',
          '',
        ].join('\n'),
        'pages/seasonal-menu.yaml': [
          'name: seasonal-menu',
          'path: /menu',
          'components:',
          '  - { type: text, element: h1, content: Autumn breads }',
          '',
        ].join('\n'),
      })

      // THEN: it is refused, naming both pages, and the file the second page
      // lives in, so the developer knows where to look
      expect(refused.exitCode, refused.stdout).toBe(1)
      expect(refused.stderr).toContain('Pages "menu" and "seasonal-menu" both claim /menu')
      expect(refused.stderr).toContain('pages/seasonal-menu.yaml')
    }
  )

  // A path written out wins over one with a parameter, whatever the order of declaration: a page
  // declared after `/people/:id` is never read as a person named "to-review".

  test(
    'APP-PAGES-PATH-036: a page whose path is written out answers its address wherever it is declared, before a page whose path has a parameter there',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a directory whose person page is declared first, then the page of
      // the people to review, then the page of one team, then the catch-all help
      await startServerWithSchema(directoryApp)

      // WHEN: the reader opens the people to review
      // THEN: that page answers, though the person page also fits the address
      await expectDirectoryPagesAnswer(page)
    }
  )

  // ─── Merged @regression ─────────────────────────────────────────────

  test(
    'APP-PAGES-ROUTING-REGRESSION: developer configures static, dynamic, wildcard, and reserved page paths across full workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      const backofficeOwner = {
        email: 'owner@example.com',
        password: 'OwnerPass123!',
        name: 'Shop Owner',
      }
      // 9 sequential `startServerWithSchema` restarts + 25 `page.goto`
      // navigations take most of the default 180s budget on a loaded CI runner. 240_000 ms gives
      // headroom for assertions on top of the navigation cost. Same budget as the
      // migrations/schema-evolution regressions.
      test.setTimeout(240_000)

      // ── US-PAGES-CREATING-PAGES-004: Page Paths (Routing) ──────────────────────────────────
      // ========================================================================
      // Group 1: Standard pages with '/' homepage (001, 003, 006, 008)
      // ========================================================================
      await test.step('Setup: Start server with comprehensive standard pages', async () => {
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            { name: 'Home', path: '/', meta: { lang: 'en-US', title: 'Home' }, components: [] },
            {
              name: 'About',
              path: '/about',
              meta: { lang: 'en-US', title: 'About' },
              components: [],
            },
            {
              name: 'Pricing',
              path: '/pricing',
              meta: { lang: 'en-US', title: 'Pricing' },
              components: [],
            },
            {
              name: 'Contact',
              path: '/contact',
              meta: { lang: 'en-US', title: 'Contact' },
              components: [],
            },
          ],
        })
      })

      await test.step('APP-PAGES-PATH-001: Validate as homepage path', async () => {
        await page.goto('/')
        await expect(page).toHaveURL('/')
        await expect(page.locator('[data-testid="page-home"]')).toBeVisible()
      })

      await test.step('APP-PAGES-PATH-003: Accept paths with leading slash', async () => {
        await page.goto('/about')
        await expect(page).toHaveURL('/about')
        await page.goto('/pricing')
        await expect(page).toHaveURL('/pricing')
      })

      await test.step('APP-PAGES-PATH-006: Provide examples for typical URL patterns', async () => {
        await page.goto('/')
        await expect(page).toHaveURL('/')
        await page.goto('/about')
        await expect(page).toHaveURL('/about')
      })

      await test.step('APP-PAGES-PATH-008: Ensure unique routing for all pages', async () => {
        await page.goto('/')
        await expect(page.locator('[data-testid="page-home"]')).toBeVisible()
        await page.goto('/about')
        await expect(page.locator('[data-testid="page-about"]')).toBeVisible()
      })

      // ========================================================================
      // Group 2: Various path patterns - multi-level, kebab-case, dynamic (002, 004, 005, 009, 010)
      // ========================================================================
      await test.step('Setup: Start server with diverse path patterns', async () => {
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            // Single-level paths (002)
            {
              name: 'About',
              path: '/about',
              meta: { lang: 'en-US', title: 'About' },
              components: [],
            },
            // Multi-level paths (004)
            {
              name: 'ProductPricing',
              path: '/products/pricing',
              meta: { lang: 'en-US', title: 'Pricing' },
              components: [],
            },
            {
              name: 'BlogArticle',
              path: '/blog/article',
              meta: { lang: 'en-US', title: 'Article' },
              components: [],
            },
            // Kebab-case paths (005)
            {
              name: 'Team',
              path: '/our-team',
              meta: { lang: 'en-US', title: 'Our Team' },
              components: [],
            },
            {
              name: 'ContactUs',
              path: '/contact-us',
              meta: { lang: 'en-US', title: 'Contact Us' },
              components: [],
            },
            // Title mapping test (009)
            {
              name: 'Pricing',
              path: '/pricing',
              meta: { lang: 'en-US', title: 'Pricing Plans' },
              components: [],
            },
            // Dynamic route parameters (010)
            {
              name: 'BlogPost',
              path: '/blog/:slug',
              meta: { lang: 'en-US', title: 'Blog' },
              components: [],
            },
            {
              name: 'Product',
              path: '/products/:id',
              meta: { lang: 'en-US', title: 'Product' },
              components: [],
            },
          ],
        })
      })

      await test.step('APP-PAGES-PATH-002: Follow shared path pattern from common definitions', async () => {
        await page.goto('/about')
        await expect(page).toHaveURL('/about')
      })

      await test.step('APP-PAGES-PATH-004: Accept multi-level URL paths', async () => {
        await page.goto('/products/pricing')
        await expect(page).toHaveURL('/products/pricing')
        await page.goto('/blog/article')
        await expect(page).toHaveURL('/blog/article')
      })

      await test.step('APP-PAGES-PATH-005: Accept kebab-case URL segments', async () => {
        await page.goto('/our-team')
        await expect(page).toHaveURL('/our-team')
        await page.goto('/contact-us')
        await expect(page).toHaveURL('/contact-us')
      })

      await test.step('APP-PAGES-PATH-009: Map URL to page configuration for rendering', async () => {
        await page.goto('/pricing')
        await expect(page).toHaveURL('/pricing')
        await expect(page).toHaveTitle('Pricing Plans')
        await expect(page.locator('[data-testid="page-pricing"]')).toBeVisible()
      })

      await test.step('APP-PAGES-PATH-010: Support dynamic route parameters', async () => {
        await page.goto('/blog/hello-world')
        await expect(page).toHaveURL('/blog/hello-world')
        await expect(page.locator('[data-slug="hello-world"]')).toBeVisible()
        await page.goto('/products/123')
        await expect(page).toHaveURL('/products/123')
        await expect(page.locator('[data-product-id="123"]')).toBeVisible()
      })

      // ========================================================================
      // Group 3: Validation error test (007) - No server restart needed
      // ========================================================================
      await test.step('APP-PAGES-PATH-007: Fail validation when path is missing', async () => {
        await expect(async () => {
          await startServerWithSchema({
            name: 'test-app',
            // @ts-expect-error — testing invalid schema (missing required path)
            pages: [{ name: 'About', meta: { lang: 'en-US', title: 'About' }, components: [] }],
          })
        }).rejects.toThrow()
      })

      // ========================================================================
      // Group 4: DefaultHomePage with components, NO pages (011, 014) - CONFLICTING
      // ========================================================================
      await test.step('Setup: Start server with components but NO pages (DefaultHomePage)', async () => {
        await startServerWithSchema({
          name: 'my-app',
          version: '1.0.0',
          description: 'My app description',
          components: [
            {
              name: 'hero',
              type: 'container',
              children: [{ type: 'text', element: 'h1', content: 'Hero Component' }],
            },
            {
              name: 'cta',
              type: 'container',
              children: [{ type: 'button', content: 'CTA Button' }],
            },
          ],
        })
      })

      await test.step('APP-PAGES-PATH-011: DefaultHomePage displays app name, version, description', async () => {
        await page.goto('/')
        await expect(page.locator('[data-testid="app-name-heading"]')).toHaveText('my-app')
        await expect(page.locator('[data-testid="app-version-badge"]')).toHaveText('1.0.0')
        await expect(page.locator('[data-testid="app-description"]')).toHaveText(
          'My app description'
        )
        await expect(page.locator('[data-component="hero"]')).toBeHidden()
      })

      await test.step('APP-PAGES-PATH-014: DefaultHomePage does NOT render components', async () => {
        await page.goto('/')
        await expect(page.locator('[data-testid="app-name-heading"]')).toHaveText('my-app')
        await expect(page.locator('[data-testid="app-version-badge"]')).toHaveText('1.0.0')
        await expect(page.locator('[data-testid="app-description"]')).toHaveText(
          'My app description'
        )
        await expect(page.locator('[data-component="hero"]')).toBeHidden()
        await expect(page.locator('[data-component="cta"]')).toBeHidden()
        await expect(page.locator('h1').filter({ hasText: 'Hero Component' })).toBeHidden()
        await expect(page.locator('button').filter({ hasText: 'CTA Button' })).toBeHidden()
      })

      // ========================================================================
      // Group 5: DefaultHomePage with pages but no '/' (012) - CONFLICTING
      // ========================================================================
      await test.step('Setup: Start server with pages but no "/" path', async () => {
        await startServerWithSchema({
          name: 'my-app',
          pages: [
            {
              name: 'about',
              path: '/about',
              meta: { lang: 'en-US', title: 'About Us', description: 'About page' },
              components: [
                {
                  type: 'container',
                  children: [{ type: 'text', element: 'h1', content: 'About Us' }],
                },
              ],
            },
          ],
        })
      })

      await test.step('APP-PAGES-PATH-012: DefaultHomePage displays when pages exist but no "/" path', async () => {
        await page.goto('/')
        await expect(page.locator('[data-testid="app-name-heading"]')).toHaveText('my-app')
        await page.goto('/about')
        await expect(page).toHaveTitle('About Us')
        await expect(page.locator('h1')).toHaveText('About Us')
      })

      // ========================================================================
      // Group 6: Custom '/' page with sections and components (013, 015) - CONFLICTING
      // ========================================================================
      await test.step('Setup: Start server with custom "/" page and components', async () => {
        await startServerWithSchema({
          name: 'my-app',
          components: [
            {
              name: 'hero',
              type: 'container',
              children: [{ type: 'text', element: 'h1', content: '$title' }],
            },
          ],
          pages: [
            {
              name: 'custom_home',
              path: '/',
              meta: { lang: 'en-US', title: 'Custom Home', description: 'Custom home page' },
              components: [
                {
                  type: 'container',
                  element: 'section',
                  props: { id: 'hero-section' },
                  children: [{ type: 'text', element: 'h1', content: 'Custom Homepage' }],
                },
                { component: 'hero', vars: { title: 'Welcome Home' } },
              ],
            },
          ],
        })
      })

      await test.step('APP-PAGES-PATH-013: Custom page renders when "/" path exists', async () => {
        await page.goto('/')
        await expect(page).toHaveTitle('Custom Home')
        await expect(page.locator('[data-testid="page-custom-home"]')).toBeVisible()
        await expect(page.locator('section#hero-section h1')).toHaveText('Custom Homepage')
        await expect(page.locator('[data-testid="app-name-heading"]')).toBeHidden()
      })

      await test.step('APP-PAGES-PATH-015: Custom "/" page renders components from sections', async () => {
        await page.goto('/')
        await expect(page).toHaveTitle('Custom Home')
        await expect(page.locator('[data-testid="page-custom-home"]')).toBeVisible()
        await expect(page.locator('[data-component="hero"] h1')).toHaveText('Welcome Home')
        await expect(page.locator('[data-testid="app-name-heading"]')).toBeHidden()
        await expect(page.locator('[data-component="hero"]')).toBeVisible()
      })

      // ========================================================================
      // Group 7: Custom error pages (016, 018)
      // ========================================================================
      await test.step('Setup: Start server with custom 404 and 500 error pages', async () => {
        await startServerWithSchema({
          name: 'my-app',
          pages: [
            { name: 'Home', path: '/', meta: { lang: 'en-US', title: 'Home' }, components: [] },
            {
              name: 'Custom404',
              path: '/404',
              meta: { lang: 'en-US', title: 'Custom Not Found' },
              components: [
                {
                  type: 'container',
                  children: [{ type: 'text', element: 'h1', content: 'Custom 404 Page' }],
                },
              ],
            },
            {
              name: 'Custom500',
              path: '/500',
              meta: { lang: 'en-US', title: 'Custom Server Error' },
              components: [
                {
                  type: 'container',
                  children: [{ type: 'text', element: 'h1', content: 'Custom 500 Page' }],
                },
              ],
            },
          ],
        })
      })

      await test.step('APP-PAGES-PATH-016: Custom 404 page renders at /404 path', async () => {
        await page.goto('/nonexistent')
        await expect(page).toHaveTitle('Custom Not Found')
        await expect(page.locator('h1')).toHaveText('Custom 404 Page')
      })

      await test.step('APP-PAGES-PATH-018: Custom 500 page renders at /500 path', async () => {
        await page.goto('/500')
        await expect(page).toHaveTitle('Custom Server Error')
        await expect(page.locator('h1')).toHaveText('Custom 500 Page')
      })

      // ========================================================================
      // Group 8: Default error pages (017, 019)
      // ========================================================================
      await test.step('Setup: Start server without custom error pages', async () => {
        await startServerWithSchema({
          name: 'my-app',
          pages: [
            { name: 'Home', path: '/', meta: { lang: 'en-US', title: 'Home' }, components: [] },
          ],
        })
      })

      await test.step('APP-PAGES-PATH-017: Default NotFoundPage renders when no custom 404 exists', async () => {
        await page.goto('/nonexistent')
        await expect(page).toHaveTitle('404 - Not Found')
        await expect(page.locator('h1')).toHaveText('404')
      })

      await test.step('APP-PAGES-PATH-019: Default ErrorPage renders when no custom 500 exists', async () => {
        await page.goto('/test/error')
        await expect(page).toHaveTitle('500 - Internal Server Error')
        await expect(page.locator('h1')).toHaveText('500')
      })

      await test.step('APP-PAGES-PATH-020: Default NotFoundPage uses theme tokens (not hard-coded gray/blue)', async () => {
        await page.goto('/nonexistent')
        await expect(page).toHaveTitle('404 - Not Found')
        const codeHeading = page.locator('h1')
        await expect(codeHeading).toHaveText('404')
        await expectSomeWrapperPaintsBackground(page, codeHeading)
        await expectTokenBound(codeHeading, 'color', FOREGROUND)
        await expectTokenBound(
          page.getByText('Page not found', { exact: true }),
          'color',
          MUTED_FOREGROUND
        )
        await expectTokenBound(page.getByRole('link', { name: 'Go back home' }), 'color', PRIMARY)
      })

      // ========================================================================
      // Group 9: a declared "/" that refuses to render (032)
      // ========================================================================
      await test.step('Setup: Start server with a declared "/" bound to an admin-only record', async () => {
        await startServerWithSchema(
          {
            name: 'northwind-backoffice',
            version: '3.2.0',
            description: 'Internal back office for the Northwind shop',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            pages: [
              {
                name: 'front-desk',
                path: '/',
                meta: { lang: 'en-US', title: 'Front desk', description: 'What needs attention' },
                dataSource: { system: { endpoint: '/api/admin/attention' } },
                components: [
                  { type: 'text', element: 'h1', content: 'Front desk' },
                  {
                    type: 'text',
                    props: { 'data-testid': 'failed-runs' },
                    content: 'Failed runs: $record.failedRuns',
                  },
                ],
              },
              {
                name: 'opening-hours',
                path: '/hours',
                meta: { lang: 'en-US', title: 'Opening hours', description: 'When we are open' },
                components: [{ type: 'text', element: 'h1', content: 'Opening hours' }],
              },
            ],
          } as const,
          { adminBootstrap: backofficeOwner }
        )
      })

      await test.step('APP-PAGES-PATH-032: a declared "/" page that refuses to render is a 404, never the DefaultHomePage', async () => {
        const response = await page.goto('/')
        expect(response?.status()).toBe(404)
        await expect(page).toHaveTitle('404 - Not Found')
        await expect(page.locator('[data-testid="app-name-heading"]')).toHaveCount(0)
        await expect(page.locator('[data-testid="app-version-badge"]')).toHaveCount(0)
        expect(await page.content()).not.toContain('Internal back office for the Northwind shop')

        const hours = await page.goto('/hours')
        expect(hours?.status()).toBe(200)

        await signIn({ email: backofficeOwner.email, password: backofficeOwner.password })
        const signedIn = await page.goto('/')
        expect(signedIn?.status()).toBe(200)
        await expect(page.getByRole('heading', { level: 1, name: 'Front desk' })).toBeVisible()
        await expect(page.getByTestId('failed-runs')).toHaveText('Failed runs: 0')
      })

      await test.step('APP-PAGES-PATH-033: sovrium validate refuses two pages at one path and passes /menu beside /menu/:slug', async () => {
        const refused = await validateProject({
          'app.yaml': [
            'name: bakery-marceau',
            'pages:',
            bakeryPage('menu', '/menu', 'Our breads'),
            bakeryPage('seasonal-menu', '/menu', 'Autumn breads'),
            '',
          ].join('\n'),
        })
        expect(refused.exitCode, refused.stdout).toBe(1)
        expect(refused.stderr).toContain('Pages "menu" and "seasonal-menu" both claim /menu')
        const accepted = await validateProject({
          'app.yaml': [
            'name: bakery-marceau',
            'pages:',
            bakeryPage('menu', '/menu', 'Our breads'),
            bakeryPage('bread', '/menu/:slug', 'A bread'),
            '',
          ].join('\n'),
        })
        expect(accepted.exitCode, accepted.stderr).toBe(0)
      })

      await test.step('APP-PAGES-PATH-034: /menu and /menu/ are one address', async () => {
        const refused = await validateProject({
          'app.yaml': [
            'name: bakery-marceau',
            'pages:',
            bakeryPage('menu', '/menu', 'Our breads'),
            bakeryPage('menu-new', '/menu/', 'Our new breads'),
            '',
          ].join('\n'),
        })
        expect(refused.exitCode, refused.stdout).toBe(1)
        expect(refused.stderr).toContain('Pages "menu" and "menu-new" both claim /menu')
      })

      await test.step('APP-PAGES-PATH-035: a duplicate reached through a $ref page file names that file', async () => {
        const refused = await validateProject({
          'app.yaml': [
            'name: bakery-marceau',
            'pages:',
            bakeryPage('menu', '/menu', 'Our breads'),
            '  - $ref: ./pages/seasonal-menu.yaml',
            '',
          ].join('\n'),
          'pages/seasonal-menu.yaml': [
            'name: seasonal-menu',
            'path: /menu',
            'components:',
            '  - { type: text, element: h1, content: Autumn breads }',
            '',
          ].join('\n'),
        })
        expect(refused.exitCode, refused.stdout).toBe(1)
        expect(refused.stderr).toContain('Pages "menu" and "seasonal-menu" both claim /menu')
        expect(refused.stderr).toContain('pages/seasonal-menu.yaml')
      })

      await test.step('APP-PAGES-PATH-036: a written-out path answers its address before a parameter, wherever it is declared', async () => {
        await startServerWithSchema(directoryApp, { freshDatabase: true })
        await expectDirectoryPagesAnswer(page)
      })
    }
  )
})
