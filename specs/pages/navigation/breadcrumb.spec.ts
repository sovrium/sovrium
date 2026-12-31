/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  createTempConfigFile,
  cleanupTempConfigFile,
} from '@/specs/fixtures/cli'
import { expectTokenBound, expectTokenNotBound } from '@/specs/fixtures/token-contract'
import type { AppEncoded } from '@/domain/models/app'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Breadcrumb Component
 *
 */

/**
 * The trail Home / Products / Widget Pro named with shadcn/ui's Breadcrumb
 * parts: `breadcrumb` on the landmark, `breadcrumb-list` on its ordered list,
 * one `breadcrumb-item` per crumb, `breadcrumb-link` on each ancestor and
 * `breadcrumb-page` on the current crumb, which is a span rather than a link
 * (the current crumb deliberately does not take shadcn's `role="link"`), and a
 * `breadcrumb-separator` list item between each pair, hidden from assistive
 * technology and still drawing the authored `/`.
 */
async function expectBreadcrumbAnatomy(page: Page): Promise<void> {
  const trail = page.getByRole('navigation', { name: 'Breadcrumb' })
  await expect(trail).toHaveAttribute('data-slot', 'breadcrumb')

  const list = trail.locator('ol[data-slot="breadcrumb-list"]')
  await expect(list).toHaveCount(1)
  await expect(list.locator('li[data-slot="breadcrumb-item"]')).toHaveCount(3)

  await expect(list.getByRole('link', { name: 'Home' })).toHaveAttribute(
    'data-slot',
    'breadcrumb-link'
  )
  await expect(list.getByRole('link', { name: 'Products' })).toHaveAttribute(
    'data-slot',
    'breadcrumb-link'
  )

  const current = list.locator('span[data-slot="breadcrumb-page"]')
  await expect(current).toHaveText('Widget Pro')
  await expect(current).toHaveAttribute('aria-current', 'page')
  await expect(list.getByRole('link', { name: 'Widget Pro' })).toHaveCount(0)

  const separators = list.locator('li[data-slot="breadcrumb-separator"]')
  await expect(separators).toHaveCount(2)
  for (const separator of await separators.all()) {
    await expect(separator).toHaveAttribute('role', 'presentation')
    await expect(separator).toHaveAttribute('aria-hidden', 'true')
    await expect(separator).toHaveText('/')
  }
}

test.describe('US-PAGES-NAVIGATION-001: Breadcrumb Component', () => {
  const breadcrumbSchema = {
    name: 'test-app',
    pages: [
      {
        id: '1',
        name: 'product-detail',
        path: '/products/widget-pro',
        components: [
          {
            type: 'breadcrumb',
            props: { id: 'page-breadcrumb' },
            breadcrumbItems: [
              { label: 'Home', href: '/', icon: 'home' },
              { label: 'Products', href: '/products' },
              { label: 'Widget Pro' },
            ],
            separator: '/',
          },
        ],
      },
    ],
  } as const

  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-NAVCOMP-BREADCRUMB-001: type: breadcrumb renders a trail of navigation segments',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a breadcrumb trail: Home > Products > Widget Pro
      await startServerWithSchema(breadcrumbSchema)

      // WHEN: user navigates to the page
      await page.goto('/products/widget-pro')

      // THEN: all breadcrumb segments are visible
      await expect(page.getByRole('navigation', { name: /breadcrumb/i })).toBeVisible()
      await expect(page.getByRole('link', { name: 'Home' })).toBeVisible()
      await expect(page.getByRole('link', { name: 'Products' })).toBeVisible()
      // Current page (last item) should not be a link
      await expect(page.getByText('Widget Pro')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-NAVCOMP-BREADCRUMB-002: separator character is displayed between breadcrumb items',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a breadcrumb with "/" separator
      await startServerWithSchema(breadcrumbSchema)

      // WHEN: user navigates to the page
      await page.goto('/products/widget-pro')

      // THEN: separator characters appear between items
      const nav = page.getByRole('navigation', { name: /breadcrumb/i })
      await expect(nav).toBeVisible()
      // The breadcrumb trail should contain separators (usually rendered as aria-hidden)
      const separators = nav.locator('[aria-hidden="true"]')
      expect(await separators.count()).toBeGreaterThanOrEqual(2)
    }
  )

  test(
    'APP-PAGES-NAVCOMP-BREADCRUMB-003: breadcrumb items with icon render an SVG icon before the label',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a breadcrumb where "Home" has icon: "home"
      await startServerWithSchema(breadcrumbSchema)

      // WHEN: user navigates to the page
      await page.goto('/products/widget-pro')

      // THEN: the Home link contains an SVG icon
      const homeLink = page.getByRole('link', { name: 'Home' })
      await expect(homeLink).toBeVisible()
      await expect(homeLink.locator('svg')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-NAVCOMP-BREADCRUMB-008: names its parts as shadcn/ui does: the trail, its list, each crumb, each link, the current page and each separator name their part, and the current page is no link',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the trail Home / Products / Widget Pro
      await startServerWithSchema(breadcrumbSchema)

      // WHEN: user navigates to the page
      await page.goto('/products/widget-pro')

      // THEN: the parts carry shadcn/ui's names (Reference: shadcn/ui Breadcrumb)
      await expectBreadcrumbAnatomy(page)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-NAVCOMP-BREADCRUMB-REGRESSION: breadcrumb trail renders with segments and icons',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      await startServerWithSchema(breadcrumbSchema)
      await page.goto('/products/widget-pro')

      await test.step('APP-PAGES-NAVCOMP-BREADCRUMB-001: renders navigation segments', async () => {
        await expect(page.getByRole('navigation', { name: /breadcrumb/i })).toBeVisible()
        await expect(page.getByRole('link', { name: 'Home' })).toBeVisible()
        await expect(page.getByRole('link', { name: 'Products' })).toBeVisible()
        await expect(page.getByText('Widget Pro')).toBeVisible()
      })

      await test.step('APP-PAGES-NAVCOMP-BREADCRUMB-002: separator appears between items', async () => {
        const nav = page.getByRole('navigation', { name: /breadcrumb/i })
        const separators = nav.locator('[aria-hidden="true"]')
        expect(await separators.count()).toBeGreaterThanOrEqual(2)
      })

      await test.step('APP-PAGES-NAVCOMP-BREADCRUMB-003: icon renders on Home item', async () => {
        await expect(page.getByRole('link', { name: 'Home' }).locator('svg')).toBeVisible()
      })

      await test.step('APP-PAGES-NAVCOMP-BREADCRUMB-008: the parts carry the shadcn/ui names', async () => {
        await expectBreadcrumbAnatomy(page)
      })

      {
        // A story starts on the page the test started on.
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })

        await test.step('APP-PAGES-NAVCOMP-BREADCRUMB-REGRESSION-2: a reader follows a docs breadcrumb painted in the theme roles, in either scheme', async () => {
          await startServerWithSchema(docsCollectionApp, { freshDatabase: true })
        })

        await test.step('APP-PAGES-NAVCOMP-BREADCRUMB-004: separators muted, current crumb foreground', async () => {
          for (const scheme of ['light', 'dark'] as const) {
            await page.emulateMedia({ colorScheme: scheme })
            await page.goto('/docs/guides/setup')
            await expect(
              page.getByRole('navigation', { name: 'Breadcrumb' }).locator('[aria-current="page"]')
            ).toBeVisible()
            await expectDocsCrumbRoles(page, scheme)
          }
        })
      }

      {
        // ── Story: APP-PAGES-NAVCOMP-BREADCRUMB-REGRESSION-3 (-005, -006, -007, -012, -011)
        await page.emulateMedia({ colorScheme: null })

        await test.step('APP-PAGES-NAVCOMP-BREADCRUMB-REGRESSION-3: an account manager climbs a six-level contract trail through its collapsed crumbs — APP-PAGES-NAVCOMP-BREADCRUMB-007: a maxItems below 3 is refused', async () => {
          const result = await validateBreadcrumbConfig(deepTrailApp({ maxItems: 2 }))
          expect(result.exitCode).toBe(1)
          expect(result.stderr).toContain('maxItems')
        })

        await test.step('APP-PAGES-NAVCOMP-BREADCRUMB-005: the middle crumbs collapse', async () => {
          await startServerWithSchema(deepTrailApp({ maxItems: 3, collapse: 'menu' }), {
            freshDatabase: true,
          })
          await page.goto('/clients/maison-dufour/contracts/2026/maintenance')
          await expect(contractTrail(page).getByRole('link', { name: 'Home' })).toBeVisible()
          await expect(contractTrail(page).getByRole('link', { name: 'Clients' })).toHaveCount(0)
        })

        await test.step('APP-PAGES-NAVCOMP-BREADCRUMB-006: a collapsed crumb is reached from the menu', async () => {
          await contractTrail(page).getByRole('button', { name: 'More' }).click()
          await page.getByRole('menuitem', { name: 'Maison Dufour' }).click()
          await expect(page).toHaveURL('/clients/maison-dufour')
        })

        await test.step('APP-PAGES-NAVCOMP-BREADCRUMB-012: a phone’s menu also lists the crumbs only a phone hides', async () => {
          await page.setViewportSize({ width: 390, height: 844 })
          await page.goto('/clients/maison-dufour/contracts/2026/maintenance')
          const trail = contractTrail(page)
          await trail.getByRole('button', { name: 'More' }).click()
          const menu = page.getByRole('menu')
          await expect(menu.getByRole('menuitem')).toHaveText([
            'Clients',
            'Maison Dufour',
            'Contracts',
            '2026',
          ])
          await menu.getByRole('menuitem', { name: '2026' }).click()
          await expect(page).toHaveURL('/clients/maison-dufour/contracts/2026')
          await page.setViewportSize({ width: 1280, height: 800 })
          await page.goto('/clients/maison-dufour/contracts/2026/maintenance')
          await trail.getByRole('button', { name: 'More' }).click()
          await expect(menu.getByRole('menuitem')).toHaveText([
            'Clients',
            'Maison Dufour',
            'Contracts',
          ])
        })

        await test.step('APP-PAGES-NAVCOMP-BREADCRUMB-011: a trail that fits a desktop screen mounts no menu, and a phone’s opens one', async () => {
          await startServerWithSchema(
            deepTrailApp({ collapse: 'menu' }, [
              {
                type: 'dropdown-menu',
                triggerLabel: 'Contract actions',
                props: { id: 'contract-actions' },
                menuItems: [
                  {
                    label: 'Open the client',
                    action: { type: 'navigate', path: '/clients/maison-dufour' },
                  },
                ],
              },
            ]),
            { freshDatabase: true }
          )
          await page.goto('/clients/maison-dufour/contracts/2026/maintenance')
          const trail = contractTrail(page)
          await expect(trail.getByRole('link', { name: '2026' })).toBeVisible()
          await expect(page.locator('[data-island="dropdown-menu"]:not(nav *)')).toHaveAttribute(
            'data-island-ready',
            /.*/
          )
          await expect(trail.locator('[data-island-ready]')).toHaveCount(0)
          await page.setViewportSize({ width: 390, height: 844 })
          await trail.getByRole('button', { name: 'More' }).click()
          const menu = page.getByRole('menu')
          await expect(menu.getByRole('menuitem')).toHaveText([
            'Clients',
            'Maison Dufour',
            'Contracts',
            '2026',
          ])
          await menu.getByRole('menuitem', { name: 'Maison Dufour' }).click()
          await expect(page).toHaveURL('/clients/maison-dufour')
          await page.setViewportSize({ width: 1280, height: 800 })
        })
      }

      {
        // ── Story: APP-PAGES-NAVCOMP-BREADCRUMB-009
        await page.emulateMedia({ colorScheme: null })

        await test.step('APP-PAGES-NAVCOMP-BREADCRUMB-009: in an app with a strong primary, an ancestor crumb is muted and turns foreground on hover', async () => {
          await startServerWithSchema(brandedTrailApp, { freshDatabase: true })
          await page.goto('/projects/harbour-bridge')
          const projects = page
            .getByRole('navigation', { name: 'Breadcrumb' })
            .getByRole('link', { name: 'Projects' })
          await expectTokenBound(projects, 'color', MUTED_FOREGROUND_TOKENS)
          await expectTokenNotBound(projects, 'color', PRIMARY_TOKENS)
          await projects.hover()
          await expectTokenBound(projects, 'color', FOREGROUND_TOKENS)
        })
      }

      await test.step('APP-PAGES-NAVCOMP-BREADCRUMB-010: below 768 px a long trail keeps one line, its first crumb, one ellipsis and the current page', async () => {
        await startServerWithSchema(headerTrailApp, { freshDatabase: true })
        await page.setViewportSize({ width: 390, height: 844 })
        await page.goto('/clients/maison-dufour/contracts/annual-maintenance')
        const trail = contractTrail(page)
        const bar = page.locator('header[data-testid="contract-bar"]')
        const barBox = await bar.boundingBox()
        const trailBox = await trail.boundingBox()
        expect(trailBox!.y, 'the trail starts above its bar').toBeGreaterThanOrEqual(barBox!.y - 1)
        expect(trailBox!.y + trailBox!.height, 'the trail ends below its bar').toBeLessThanOrEqual(
          barBox!.y + barBox!.height + 1
        )
        await expect(trail.getByRole('link', { name: 'Home' })).toBeVisible()
        await expect(
          trail.locator('[data-slot="breadcrumb-ellipsis"]').filter({ visible: true })
        ).toHaveCount(1)
        await expect(trail.getByRole('link', { name: 'Contracts' })).toBeHidden()
        await expect(trail.locator('[aria-current="page"]')).toHaveAttribute(
          'title',
          CONTRACT_TITLE
        )
        await page.setViewportSize({ width: 1280, height: 800 })
        await expect(trail.getByRole('link', { name: 'Contracts' })).toBeVisible()
        await expect(
          trail.locator('[data-slot="breadcrumb-ellipsis"]').filter({ visible: true })
        ).toHaveCount(0)
      })
    }
  )
})

// ============================================================================
// The docs-article breadcrumb paints with the role tokens (APP-PAGES-NAVCOMP-
// BREADCRUMB-004)
//
// In the article header `<nav aria-label="Breadcrumb">`, the `/` separators and the current crumb
// take the theme's own `--color-muted-foreground` and `--color-foreground`, in the light scheme and
// in the dark one, never the article's prose colour they stand in.
// ============================================================================

const docsCollectionApp = {
  name: 'breadcrumb-docs-collection-app',
  design: { colorScheme: 'system' },
  pages: [
    {
      id: '1',
      name: 'docs',
      path: '/docs/:path*',
      components: [],
      contentDir: {
        directory: 'specs/fixtures/content/docs',
        slugFrom: 'filepath',
        nav: { enabled: true, groupBy: 'category' },
      },
      markdown: { layout: 'docs' },
    },
  ],
} as unknown as AppEncoded

/** The separators wear the muted-foreground role. */
const MUTED_FOREGROUND_TOKENS = ['--color-muted-foreground', '--muted-foreground'] as const
/** The current crumb wears the foreground role. */
const FOREGROUND_TOKENS = ['--color-foreground', '--foreground'] as const

/**
 * Asserts the article breadcrumb's two separators paint the muted-foreground
 * role and its current crumb the foreground role.
 */
async function expectDocsCrumbRoles(page: Page, scheme: string): Promise<void> {
  const nav = page.getByRole('navigation', { name: 'Breadcrumb' })
  const separators = nav.locator('[aria-hidden="true"]')
  // control: the trail holds two separators
  await expect(separators, scheme).toHaveCount(2)
  for (const separator of await separators.all()) {
    await expectTokenBound(separator, 'color', MUTED_FOREGROUND_TOKENS, {
      message: `${scheme} separator`,
    })
  }
  await expectTokenBound(nav.locator('[aria-current="page"]'), 'color', FOREGROUND_TOKENS, {
    message: `${scheme} current crumb`,
  })
}

/** The app's primary — the ink a bare link takes by default. */
const PRIMARY_TOKENS = ['--color-primary', '--primary'] as const

/**
 * A project page in an app whose primary is a saturated orange, under a
 * three-crumb trail. A link takes the primary by default, so this is the app in
 * which an ancestor crumb that merely inherits link styling shows: it would be
 * orange, louder than the page it leads away from.
 */
const brandedTrailApp = {
  name: 'breadcrumb-branded-trail-app',
  design: { colors: { primary: '#ea580c' } },
  pages: [
    {
      id: '1',
      name: 'project',
      path: '/projects/harbour-bridge',
      meta: { lang: 'en-US', title: 'Harbour Bridge', description: 'One project' },
      components: [
        {
          type: 'breadcrumb',
          breadcrumbItems: [
            { label: 'Home', href: '/' },
            { label: 'Projects', href: '/projects' },
            { label: 'Harbour Bridge' },
          ],
        },
      ],
    },
  ],
} as const

test.describe('US-PAGES-NAVIGATION-001: Breadcrumb role colours', () => {
  test(
    'APP-PAGES-NAVCOMP-BREADCRUMB-004: a docs article breadcrumb paints its separators in the muted-foreground role and its current crumb in the foreground role, in both schemes',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a docs collection that follows the system colour scheme
      await startServerWithSchema(docsCollectionApp)

      for (const scheme of ['light', 'dark'] as const) {
        // WHEN: the Setup guide is read in the scheme
        await page.emulateMedia({ colorScheme: scheme })
        await page.goto('/docs/guides/setup')
        const nav = page.getByRole('navigation', { name: 'Breadcrumb' })
        await expect(nav.locator('[aria-current="page"]')).toBeVisible()

        // THEN: the trail holds two separators, each wearing the muted-foreground
        // role, AND the current crumb wears the foreground role
        await expectDocsCrumbRoles(page, scheme)
      }
    }
  )

  test(
    'APP-PAGES-NAVCOMP-BREADCRUMB-009: in an app whose primary is not neutral, an ancestor crumb is written in the muted foreground, not the primary, and turns foreground on hover',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a project page in an app whose primary is orange
      await startServerWithSchema(brandedTrailApp)

      // WHEN: the reader opens the project
      await page.goto('/projects/harbour-bridge')
      const trail = page.getByRole('navigation', { name: 'Breadcrumb' })
      const projects = trail.getByRole('link', { name: 'Projects' })
      await expect(projects).toBeVisible()

      // THEN: the ancestor crumbs are written in the muted foreground — quieter
      // than the current page — and not in the app's orange
      for (const name of ['Home', 'Projects']) {
        const crumb = trail.getByRole('link', { name })
        await expectTokenBound(crumb, 'color', MUTED_FOREGROUND_TOKENS, {
          message: `${name} is written in the muted foreground`,
        })
        await expectTokenNotBound(crumb, 'color', PRIMARY_TOKENS, {
          message: `${name} is not written in the app primary`,
        })
      }

      // WHEN: the reader points at Projects
      await projects.hover()

      // THEN: it turns to the foreground, as shadcn/ui's BreadcrumbLink does
      await expectTokenBound(projects, 'color', FOREGROUND_TOKENS, {
        message: 'a hovered crumb is written in the foreground',
      })

      // AND — THE CONTROL: the crumb not under the pointer stays muted
      await expectTokenBound(
        trail.getByRole('link', { name: 'Home' }),
        'color',
        MUTED_FOREGROUND_TOKENS
      )
    }
  )
})

// ── Collapsing a long trail ──────────
//
// `maxItems` and `collapse` on `breadcrumb` (Reference: shadcn/ui Breadcrumb, its ellipsis and
// dropdown crumbs).

/** Six levels of a document store, deepest last: the trail a reader follows up. */
const DEEP_TRAIL = [
  { label: 'Home', href: '/' },
  { label: 'Clients', href: '/clients' },
  { label: 'Maison Dufour', href: '/clients/maison-dufour' },
  { label: 'Contracts', href: '/clients/maison-dufour/contracts' },
  { label: '2026', href: '/clients/maison-dufour/contracts/2026' },
  { label: 'Maintenance agreement' },
] as const

/** A contract page whose breadcrumb carries the six-level trail, then any `after` components. */
const deepTrailApp = (
  breadcrumb: Record<string, unknown>,
  after: readonly Record<string, unknown>[] = []
) => ({
  name: 'test-app',
  pages: [
    {
      id: '1',
      name: 'contract',
      path: '/clients/maison-dufour/contracts/2026/maintenance',
      meta: { lang: 'en-US', title: 'Maintenance agreement', description: 'A client contract' },
      components: [
        {
          type: 'breadcrumb',
          props: { id: 'contract-breadcrumb' },
          breadcrumbItems: DEEP_TRAIL,
          ...breadcrumb,
        },
        ...after,
      ],
    },
    {
      id: '2',
      name: 'client',
      path: '/clients/maison-dufour',
      meta: { lang: 'en-US', title: 'Maison Dufour', description: 'A client' },
      components: [{ type: 'text', element: 'h1', content: 'Maison Dufour' }],
    },
  ],
})

/** Validate a JSON config through the real CLI, cleaning the temp file up whatever happens. */
const validateBreadcrumbConfig = async (config: unknown) => {
  const configPath = await createTempConfigFile(JSON.stringify(config), 'json')
  try {
    return await captureCliCommand('validate', [configPath])
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

const contractTrail = (page: Page) => page.getByRole('navigation', { name: /breadcrumb/i })

test.describe('US-PAGES-NAVIGATION-001: a long breadcrumb collapses its middle crumbs', () => {
  test(
    'APP-PAGES-NAVCOMP-BREADCRUMB-005: maxItems keeps the first and the last crumbs and collapses the middle ones behind an ellipsis',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: A six-level trail limited to three crumbs
      await startServerWithSchema(deepTrailApp({ maxItems: 3 }))

      // WHEN: The contract page is rendered
      await page.goto('/clients/maison-dufour/contracts/2026/maintenance')
      const trail = contractTrail(page)

      // THEN: The first crumb and the last two are drawn …
      await expect(trail.getByRole('link', { name: 'Home' })).toBeVisible()
      await expect(trail.getByRole('link', { name: '2026' })).toBeVisible()
      await expect(trail.getByText('Maintenance agreement')).toHaveAttribute('aria-current', 'page')

      // … the three in between are not on the trail …
      for (const hidden of ['Clients', 'Maison Dufour', 'Contracts']) {
        await expect(trail.getByRole('link', { name: hidden })).toHaveCount(0)
      }

      // … and one ellipsis stands where they were, still named for a screen reader
      await expect(trail.getByText('More', { exact: true })).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-NAVCOMP-BREADCRUMB-006: collapse menu turns the ellipsis into a menu of the collapsed crumbs, and choosing one navigates there',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: The same trail, collapsed into a dropdown crumb
      await startServerWithSchema(deepTrailApp({ maxItems: 3, collapse: 'menu' }))
      await page.goto('/clients/maison-dufour/contracts/2026/maintenance')

      // WHEN: The reader opens the collapsed crumbs
      await contractTrail(page).getByRole('button', { name: 'More' }).click()

      // THEN: The menu lists the three hidden levels, in trail order
      const menu = page.getByRole('menu')
      await expect(menu).toBeVisible()
      await expect(menu.getByRole('menuitem')).toHaveText(['Clients', 'Maison Dufour', 'Contracts'])

      // WHEN: The reader picks the client
      await menu.getByRole('menuitem', { name: 'Maison Dufour' }).click()

      // THEN: The client page is open
      await expect(page).toHaveURL('/clients/maison-dufour')
      await expect(page.getByRole('heading', { name: 'Maison Dufour' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-NAVCOMP-BREADCRUMB-007: a maxItems below 3 is refused at validation, naming maxItems and the minimum',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: A trail asked to keep two crumbs — the first and the current page
      // would leave nothing to collapse into
      const config = deepTrailApp({ maxItems: 2 })

      // WHEN: The config is validated
      const result = await validateBreadcrumbConfig(config)

      // THEN: It is refused, naming the key and the minimum it accepts
      expect(result.exitCode).toBe(1)
      expect(result.stdout).not.toContain('Valid configuration')
      expect(result.stderr).toContain('maxItems')
      expect(result.stderr).toContain('3')

      // AND — THE CONTROL: three is accepted
      const accepted = await validateBreadcrumbConfig(deepTrailApp({ maxItems: 3 }))
      expect(accepted.exitCode).toBe(0)
    }
  )

  // ── On a phone the trail keeps one line (DEC-1812 point 4) ──
  //
  // A trail that wraps is fine in a page's flow and wrong in a bar one line
  // high: at 390 px this five-crumb trail would take three lines of a 48 px header, its first line
  // cut off above the bar and its last below it.

  test(
    'APP-PAGES-NAVCOMP-BREADCRUMB-010: below 768 px a long trail keeps one line, its first crumb, one ellipsis and the current page, whose too-long label ends in an ellipsis and keeps its full name, and a wider screen draws every crumb',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a contract page whose sticky header bar, one line high, carries a
      // five-crumb trail with long names, and which declares no maxItems
      await startServerWithSchema(headerTrailApp)

      // WHEN: the account manager opens it on a 390 px phone
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto('/clients/maison-dufour/contracts/annual-maintenance')
      const trail = contractTrail(page)
      const bar = page.locator('header[data-testid="contract-bar"]')
      await expect(bar).toBeVisible()

      // THEN: the trail stays inside its bar, on one line
      const barBox = await bar.boundingBox()
      const trailBox = await trail.boundingBox()
      expect(barBox).not.toBeNull()
      expect(trailBox).not.toBeNull()
      expect(trailBox!.y, 'the trail starts above its bar').toBeGreaterThanOrEqual(barBox!.y - 1)
      expect(trailBox!.y + trailBox!.height, 'the trail ends below its bar').toBeLessThanOrEqual(
        barBox!.y + barBox!.height + 1
      )

      // AND: it draws the first crumb, one ellipsis for the crumbs between, and the current page
      await expect(trail.getByRole('link', { name: 'Home' })).toBeVisible()
      await expect(
        trail.locator('[data-slot="breadcrumb-ellipsis"]').filter({ visible: true })
      ).toHaveCount(1)
      for (const between of ['Clients and partners', 'Maison Dufour et Fils', 'Contracts']) {
        await expect(trail.getByRole('link', { name: between }), between).toBeHidden()
      }
      const current = trail.locator('[aria-current="page"]')
      await expect(current).toBeVisible()

      // AND: the current page stays on screen, and its label, too long for the
      // room, ends in an ellipsis rather than being cut, and keeps its full name
      const currentBox = await current.boundingBox()
      expect(
        currentBox!.x + currentBox!.width,
        'the current page runs off the screen'
      ).toBeLessThanOrEqual(390)
      const reading = await current.evaluate((element) => {
        const style = window.getComputedStyle(element)
        return {
          cut: element.scrollWidth > element.clientWidth + 1,
          ellipsis: style.textOverflow === 'ellipsis' && style.overflowX === 'hidden',
          title: element.getAttribute('title'),
        }
      })
      expect(reading.cut, 'the long current label is not cut on a phone').toBe(true)
      expect(reading.ellipsis, 'the cut current label does not end in an ellipsis').toBe(true)
      expect(reading.title).toBe(CONTRACT_TITLE)

      // WHEN: the same page is read on a desktop screen
      await page.setViewportSize({ width: 1280, height: 800 })

      // THEN: every crumb is drawn and no ellipsis stands for any of them
      for (const crumb of ['Home', 'Clients and partners', 'Maison Dufour et Fils', 'Contracts']) {
        await expect(trail.getByRole('link', { name: crumb }), crumb).toBeVisible()
      }
      await expect(
        trail.locator('[data-slot="breadcrumb-ellipsis"]').filter({ visible: true })
      ).toHaveCount(0)
      await expect(current).toHaveText(CONTRACT_TITLE)
    }
  )

  // ── The phone's menu of hidden crumbs (DEC-1812 points 4 and 6) ──
  //
  // A trail that declares `collapse: menu` keeps every crumb a screen hides
  // one press away, and the menu's code reaches only a reader who uses it: a
  // desktop screen that draws every crumb never fetches or mounts it.

  test(
    'APP-PAGES-NAVCOMP-BREADCRUMB-011: a trail that declares a menu but fits a desktop screen mounts no menu there, and on a phone its ellipsis opens a menu of every crumb between the first and the current page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the six-level contract trail with `collapse: menu` and no
      // maxItems, beside a contract-actions menu of the page's own
      await startServerWithSchema(
        deepTrailApp({ collapse: 'menu' }, [
          {
            type: 'dropdown-menu',
            triggerLabel: 'Contract actions',
            props: { id: 'contract-actions' },
            menuItems: [
              {
                label: 'Open the client',
                action: { type: 'navigate', path: '/clients/maison-dufour' },
              },
            ],
          },
        ])
      )

      // WHEN: the account manager opens the contract on a desktop screen
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/clients/maison-dufour/contracts/2026/maintenance')
      const trail = contractTrail(page)

      // THEN: every crumb is drawn, so nothing stands for a hidden one …
      for (const crumb of ['Home', 'Clients', 'Maison Dufour', 'Contracts', '2026']) {
        await expect(trail.getByRole('link', { name: crumb }), crumb).toBeVisible()
      }
      await expect(trail.getByRole('button', { name: 'More' })).toBeHidden()

      // … the page's own menu is live (THE CONTROL: this page mounts a menu) …
      const actions = page.locator('[data-island="dropdown-menu"]:not(nav *)')
      await expect(actions).toHaveAttribute('data-island-ready', /.*/)
      await expect(page.getByRole('button', { name: 'Contract actions' })).toHaveAttribute(
        'aria-haspopup',
        'menu'
      )

      // … and the trail mounted no menu at all, for a control it never shows
      await expect(trail.locator('[data-island-ready]')).toHaveCount(0)
      await expect(trail.locator('[aria-haspopup="menu"]')).toHaveCount(0)

      // WHEN: she reads the same contract on a 390 px phone and presses the ellipsis
      await page.setViewportSize({ width: 390, height: 844 })
      const more = trail.getByRole('button', { name: 'More' })
      await expect(more).toBeVisible()
      await more.click()

      // THEN: the menu lists every crumb the phone hides, in trail order
      const menu = page.getByRole('menu')
      await expect(menu).toBeVisible()
      await expect(menu.getByRole('menuitem')).toHaveText([
        'Clients',
        'Maison Dufour',
        'Contracts',
        '2026',
      ])

      // WHEN: she picks the client
      await menu.getByRole('menuitem', { name: 'Maison Dufour' }).click()

      // THEN: the client page is open
      await expect(page).toHaveURL('/clients/maison-dufour')
      await expect(page.getByRole('heading', { name: 'Maison Dufour' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-NAVCOMP-BREADCRUMB-012: when maxItems already collapses a trail into a menu, the phone’s menu also lists the crumbs only a phone hides, and a desktop menu keeps to the crumbs maxItems hid',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the six-level trail kept to three crumbs, collapsed into a menu
      await startServerWithSchema(deepTrailApp({ maxItems: 3, collapse: 'menu' }))

      // WHEN: the account manager opens the contract on a 390 px phone, where
      // the trail keeps only its first crumb and the current page
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto('/clients/maison-dufour/contracts/2026/maintenance')
      const trail = contractTrail(page)
      await expect(trail.getByRole('link', { name: '2026' })).toBeHidden()

      // AND: she presses the ellipsis
      await trail.getByRole('button', { name: 'More' }).click()

      // THEN: the menu lists every crumb between the first and the current
      // page, 2026 included, though maxItems alone would have drawn it
      const menu = page.getByRole('menu')
      await expect(menu).toBeVisible()
      await expect(menu.getByRole('menuitem')).toHaveText([
        'Clients',
        'Maison Dufour',
        'Contracts',
        '2026',
      ])

      // WHEN: she picks the year
      await menu.getByRole('menuitem', { name: '2026' }).click()

      // THEN: the year's address is open
      await expect(page).toHaveURL('/clients/maison-dufour/contracts/2026')

      // WHEN: the contract is read on a desktop screen, where 2026 is drawn on the trail
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/clients/maison-dufour/contracts/2026/maintenance')
      await expect(trail.getByRole('link', { name: '2026' })).toBeVisible()
      await trail.getByRole('button', { name: 'More' }).click()

      // THEN: the menu keeps to the three crumbs maxItems hid
      await expect(menu.getByRole('menuitem')).toHaveText(['Clients', 'Maison Dufour', 'Contracts'])
    }
  )
})

/** The current page of the header trail: longer than a phone's room for it. */
const CONTRACT_TITLE = 'Annual maintenance agreement for the Laval workshop, 2026'

/**
 * A contract page whose trail sits in a sticky header bar one line high, as an
 * app shell's header carries it (APP-PAGES-NAVCOMP-BREADCRUMB-010).
 */
const headerTrailApp = {
  name: 'contract-desk',
  pages: [
    {
      id: '1',
      name: 'contract',
      path: '/clients/maison-dufour/contracts/annual-maintenance',
      meta: { lang: 'en-US', title: 'Annual maintenance', description: 'A client contract' },
      components: [
        {
          type: 'container',
          element: 'header',
          props: {
            'data-testid': 'contract-bar',
            className:
              'sticky top-0 z-10 flex h-12 shrink-0 items-center gap-2 border-b border-border bg-background px-4',
          },
          children: [
            {
              type: 'breadcrumb',
              breadcrumbItems: [
                { label: 'Home', href: '/' },
                { label: 'Clients and partners', href: '/clients' },
                { label: 'Maison Dufour et Fils', href: '/clients/maison-dufour' },
                { label: 'Contracts', href: '/clients/maison-dufour/contracts' },
                { label: CONTRACT_TITLE },
              ],
            },
          ],
        },
        { type: 'text', element: 'h1', content: CONTRACT_TITLE },
      ],
    },
  ],
} as const
