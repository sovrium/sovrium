/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for App Badge ("Built with Sovrium")
 *
 * Source: src/domain/models/app/badge/badge.ts
 *
 * App Badge Behavior:
 * - Small static link pill rendered bottom-right BY DEFAULT on all pages
 * - Positive polarity: omitted or `true` = shown; `badge: false` removes it
 *   (removal is free forever — one config line, never license-gated)
 * - Pure SSR `<a>` element: no island, no client JS, zero telemetry
 * - Dofollow link to https://sovrium.com?ref=badge (target=_blank, rel=noopener)
 * - Label follows the page's active locale via an internal platform map
 *   (en "Built with Sovrium", fr "Construit avec Sovrium", English fallback)
 * - Present on app pages, the default-homepage fallback, and error pages;
 *   hard-coded OFF on every /_admin operator-console path
 * - Contrast-safe in both light and dark themes (neutral design-token scale)
 * - Placement: `badge: { placement: 'footer' }` renders it as a static line
 *   after `<main>` (never over content), never a second `<footer>` element;
 *   `'floating'` — and every
 *   other shown form — keeps the fixed bottom-right pill
 *
 * Fixture note: `startServerWithSchema` default-injects `badge: false` so the
 * platform-wide default-ON badge doesn't churn the wider suite's baselines.
 * This file owns default-ON coverage — it passes `badge: undefined` explicitly
 * (the spread overrides the fixture's `false`, and JSON serialization drops
 * the key) to exercise the TRUE omitted-property default.
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion
 * 2. @regression tests - APP-BADGE-REGRESSION (polarity, locale, surfaces) and
 *    APP-BADGE-PLACEMENT-REGRESSION (footer line vs floating pill)
 */

// ============================================================================
// SPECIFICATION TESTS (@spec)
// Granular tests defining acceptance criteria
// ============================================================================

test(
  'APP-BADGE-001: should display badge by default when badge property is omitted',
  { tag: ['@spec', '@domain:schema'] },
  async ({ page, startServerWithSchema }) => {
    // GIVEN: server whose config has NO badge property at all
    // (`badge: undefined` overrides the fixture's default-injected `false`;
    // JSON serialization drops the key, so the server sees an omitted property)
    await startServerWithSchema(
      { name: 'badge-default-app', badge: undefined },
      { useDatabase: false }
    )

    // WHEN: user navigates to the homepage
    await page.goto('/')

    // THEN: the "Built with Sovrium" badge is visible with its accessible name
    const badge = page.getByTestId('sovrium-badge')
    await expect(badge).toBeVisible()
    await expect(page.getByRole('link', { name: 'Built with Sovrium' })).toBeVisible()

    // THEN: the badge is pinned to the viewport (fixed positioning, bottom-right)
    const position = await badge.evaluate((el) => window.getComputedStyle(el).position)
    expect(position).toBe('fixed')
    const box = await badge.boundingBox()
    const viewport = page.viewportSize()
    expect(box).not.toBeNull()
    expect(viewport).not.toBeNull()
    if (box && viewport) {
      // Anchored in the bottom-right quadrant of the viewport
      expect(box.x + box.width / 2).toBeGreaterThan(viewport.width / 2)
      expect(box.y + box.height / 2).toBeGreaterThan(viewport.height / 2)
    }
  }
)

test(
  'APP-BADGE-002: should display badge when explicitly enabled with badge: true',
  { tag: ['@spec', '@domain:schema'] },
  async ({ page, startServerWithSchema }) => {
    // GIVEN: server with the badge explicitly enabled
    await startServerWithSchema({ name: 'badge-on-app', badge: true }, { useDatabase: false })

    // WHEN: user navigates to the homepage
    await page.goto('/')

    // THEN: the badge is visible with the English label
    const badge = page.getByTestId('sovrium-badge')
    await expect(badge).toBeVisible()
    await expect(badge).toHaveText('Built with Sovrium')
  }
)

test(
  'APP-BADGE-003: should remove badge entirely with badge: false',
  { tag: ['@spec', '@domain:schema'] },
  async ({ page, startServerWithSchema }) => {
    // GIVEN: server with the badge removed via the single opt-out line
    await startServerWithSchema({ name: 'badge-off-app', badge: false }, { useDatabase: false })

    // WHEN: user navigates to the homepage
    await page.goto('/')

    // THEN: no badge element exists anywhere in the document
    await expect(page.getByTestId('sovrium-badge')).toHaveCount(0)
  }
)

test(
  'APP-BADGE-004: should translate badge label following the page active locale',
  { tag: ['@spec', '@domain:schema'] },
  async ({ page, startServerWithSchema }) => {
    // GIVEN: bilingual app (en default, fr supported) with the badge enabled
    await startServerWithSchema(
      {
        name: 'badge-i18n-app',
        badge: true,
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
            meta: { title: 'Home' },
            components: [
              {
                type: 'text',
                element: 'h1',
                content: 'Welcome',
                i18n: { fr: { content: 'Bienvenue' } },
              },
            ],
          },
        ],
      },
      { useDatabase: false }
    )

    // WHEN: user views the default-locale page
    await page.goto('/')

    // THEN: the badge label is English
    await expect(page.getByTestId('sovrium-badge')).toHaveText('Built with Sovrium')

    // WHEN: user views the French-locale page via the /fr/ URL prefix
    await page.goto('/fr/')

    // THEN: the badge label follows the active locale into French
    await expect(page.getByTestId('sovrium-badge')).toHaveText('Construit avec Sovrium')
  }
)

test(
  'APP-BADGE-005: should link to sovrium.com as a dofollow link with safe attributes',
  { tag: ['@spec', '@domain:schema'] },
  async ({ page, startServerWithSchema }) => {
    // GIVEN: server with the badge enabled
    await startServerWithSchema({ name: 'badge-link-app', badge: true }, { useDatabase: false })

    // WHEN: user navigates to the homepage
    await page.goto('/')

    // THEN: the badge is a static link with the exact attribution URL
    const badge = page.getByTestId('sovrium-badge')
    await expect(badge).toHaveAttribute('href', 'https://sovrium.com?ref=badge')

    // THEN: it opens in a new tab without leaking the opener
    await expect(badge).toHaveAttribute('target', '_blank')
    await expect(badge).toHaveAttribute('rel', 'noopener')

    // THEN: the link is dofollow (rel carries NO nofollow directive)
    await expect(badge).not.toHaveAttribute('rel', /nofollow/)
  }
)

test(
  'APP-BADGE-006: should display badge on the 404 error page',
  { tag: ['@spec', '@domain:schema'] },
  async ({ page, startServerWithSchema }) => {
    // GIVEN: server with the badge enabled and no custom 404 page
    await startServerWithSchema({ name: 'badge-error-app', badge: true }, { useDatabase: false })

    // WHEN: user navigates to a path that does not exist
    await page.goto('/this-page-does-not-exist')

    // THEN: the static 404 fallback page still carries the badge
    const badge = page.getByTestId('sovrium-badge')
    await expect(badge).toBeVisible()
    await expect(badge).toHaveAttribute('href', 'https://sovrium.com?ref=badge')
  }
)

test(
  'APP-BADGE-007: should never display badge on the /_admin operator console',
  { tag: ['@spec', '@domain:schema'] },
  async ({ page, startServerWithSchema, signIn }) => {
    // GIVEN: app with auth and the badge explicitly OPTED IN, plus a bootstrapped admin
    const admin = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Badge Admin' }
    await startServerWithSchema(
      {
        name: 'badge-admin-app',
        badge: true,
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [{ name: 'contacts', fields: [{ name: 'email', type: 'single-line-text' }] }],
      },
      { adminBootstrap: admin }
    )
    await signIn({ email: admin.email, password: admin.password })

    // WHEN: the admin visits an app page
    await page.goto('/')

    // THEN: the app surface shows the badge (the app opted in)
    await expect(page.getByTestId('sovrium-badge')).toBeVisible()

    // WHEN: the admin opens the /_admin operator console
    await page.goto('/_admin')

    // THEN: the console shell renders, and it carries NO badge — the operator
    // console is hard-coded badge-free even though the app opted in
    await expect(page.getByTestId('admin-sidebar')).toBeVisible()
    await expect(page.getByTestId('sovrium-badge')).toHaveCount(0)
  }
)

test(
  'APP-BADGE-008: should remain visible and contrast-adapted in dark theme',
  { tag: ['@spec', '@domain:schema'] },
  async ({ page, startServerWithSchema }) => {
    // GIVEN: server with the badge enabled
    await startServerWithSchema({ name: 'badge-dark-app', badge: true }, { useDatabase: false })

    // WHEN: user navigates to the homepage in the default (light) theme
    await page.goto('/')
    const badge = page.getByTestId('sovrium-badge')
    await expect(badge).toBeVisible()
    const lightBackground = await badge.evaluate(
      (el) => window.getComputedStyle(el).backgroundColor
    )

    // WHEN: the dark theme is activated on the document root
    await page.evaluate(() => document.documentElement.classList.add('dark'))

    // THEN: the badge stays visible in dark mode
    await expect(badge).toBeVisible()

    // THEN: its surface adapts to the dark neutral scale (background differs
    // from the light theme — poll to absorb the CSS color transition)
    await expect
      .poll(async () => badge.evaluate((el) => window.getComputedStyle(el).backgroundColor))
      .not.toBe(lightBackground)
  }
)

// ----------------------------------------------------------------------------
// Placement (`badge: { placement }`)
//
// Fixture: a page whose last row of content — a request form's submit button —
// sits in the bottom-right corner of the window, exactly where the floating
// pill is pinned. With `floating` the two overlap; with `footer` the badge must leave the window
// corner and render as a line after `<main>`, so no content box intersects it. The line is not a
// `<footer>` element of its own: a page that draws its own footer keeps one.
// ----------------------------------------------------------------------------

const placementPages = [
  {
    name: 'home',
    path: '/',
    components: [
      {
        type: 'container' as const,
        props: { className: 'flex min-h-screen flex-col items-end justify-end gap-2 p-3' },
        children: [
          {
            type: 'text' as const,
            element: 'p' as const,
            props: { id: 'request-note' },
            content: 'We answer every request within two business days.',
          },
          {
            type: 'button' as const,
            props: { id: 'submit-request' },
            content: 'Send my request',
          },
        ],
      },
    ],
  },
]

/** Box of an element in page coordinates (independent of the scroll offset). */
type PageBox = {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

const boxesIntersect = (a: PageBox, b: PageBox): boolean =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

test(
  'APP-BADGE-009: should render the badge as a footer line after main, outside any footer element, without overlapping content when placement is footer',
  { tag: ['@spec', '@domain:schema'] },
  async ({ page, startServerWithSchema }) => {
    // GIVEN: an app that asks for the footer placement, on a page whose submit
    // button occupies the bottom-right corner of the window
    await startServerWithSchema(
      { name: 'badge-footer-app', badge: { placement: 'footer' }, pages: placementPages },
      { useDatabase: false }
    )

    // WHEN: the user opens the page
    await page.goto('/')
    const badge = page.getByTestId('sovrium-badge')
    await expect(badge).toBeVisible()
    await expect(page.getByRole('button', { name: 'Send my request' })).toBeVisible()

    // THEN: the badge is a line that follows <main> in document order, is no
    // <footer> element of its own, and sits in the document flow (not pinned)
    const layout = await badge.evaluate((el) => {
      const main = document.querySelector('main')
      return {
        inFooter: el.closest('footer') !== null,
        followsMain:
          main !== null &&
          !main.contains(el) &&
          (main.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
        position: window.getComputedStyle(el).position,
      }
    })
    expect(layout.inFooter, 'the badge line must not be a second <footer> element').toBe(false)
    expect(layout.followsMain, 'the badge line must come after <main>').toBe(true)
    expect(['static', 'relative']).toContain(layout.position)

    // THEN: no content element inside <main> shares a single pixel with it
    const boxes = await page.evaluate(() => {
      // Defined inside the serialised callback because it runs in the browser.
      // eslint-disable-next-line unicorn/consistent-function-scoping
      const toPageBox = (el: Element) => {
        const r = el.getBoundingClientRect()
        return {
          x: r.x + window.scrollX,
          y: r.y + window.scrollY,
          width: r.width,
          height: r.height,
        }
      }
      const badgeEl = document.querySelector('[data-testid="sovrium-badge"]')
      const content = Array.from(document.querySelectorAll('main *')).filter((el) => {
        const r = el.getBoundingClientRect()
        return r.width > 0 && r.height > 0 && el.children.length === 0
      })
      return {
        badge: badgeEl === null ? null : toPageBox(badgeEl),
        content: content.map((el) => ({ label: el.textContent?.trim() ?? '', box: toPageBox(el) })),
      }
    })
    expect(boxes.badge).not.toBeNull()
    expect(boxes.content.map((c) => c.label)).toContain('Send my request')
    const overlapping = boxes.content
      .filter((c) => boxes.badge !== null && boxesIntersect(boxes.badge, c.box))
      .map((c) => c.label)
    expect(overlapping, 'the footer badge must not overlap any content').toEqual([])
  }
)

test(
  'APP-BADGE-010: should keep the badge pinned bottom-right when placement is floating',
  { tag: ['@spec', '@domain:schema'] },
  async ({ page, startServerWithSchema }) => {
    // GIVEN: an app that names the default placement explicitly
    await startServerWithSchema(
      { name: 'badge-floating-app', badge: { placement: 'floating' }, pages: placementPages },
      { useDatabase: false }
    )

    // WHEN: the user opens the page
    await page.goto('/')
    const badge = page.getByTestId('sovrium-badge')

    // THEN: the badge is shown, pinned to the window, and not moved into a footer
    await expect(badge).toBeVisible()
    const layout = await badge.evaluate((el) => ({
      position: window.getComputedStyle(el).position,
      inFooter: el.closest('footer') !== null,
    }))
    expect(layout.position).toBe('fixed')
    expect(layout.inFooter).toBe(false)

    // THEN: it is anchored in the bottom-right quadrant of the window
    const box = await badge.boundingBox()
    const viewport = page.viewportSize()
    expect(box).not.toBeNull()
    expect(viewport).not.toBeNull()
    if (box && viewport) {
      expect(box.x + box.width / 2).toBeGreaterThan(viewport.width / 2)
      expect(box.y + box.height / 2).toBeGreaterThan(viewport.height / 2)
    }
  }
)

// ----------------------------------------------------------------------------
// Footer placement inside a full-height sidebar shell (APP-BADGE-014)
//
// In a page laid out as a window-high shell — a sidebar column beside an inset that scrolls on its
// own — a line drawn after `<main>` would sit below the shell and give the document a second
// scroll. The badge closes the inset instead. The fixture is that shell: a `flex h-screen
// overflow-hidden` row holding a sidebar column and an inset taller than the window that scrolls
// itself.
// ----------------------------------------------------------------------------

const shellPages = [
  {
    name: 'pipeline',
    path: '/',
    components: [
      {
        type: 'container' as const,
        props: { className: 'flex h-screen overflow-hidden' },
        children: [
          {
            type: 'container' as const,
            element: 'aside' as const,
            props: { id: 'shell-sidebar', className: 'flex w-56 flex-none flex-col border-r' },
            children: [
              {
                type: 'sidebar' as const,
                props: { id: 'app-sidebar' },
                groups: [
                  {
                    label: 'Workspace',
                    items: [
                      { label: 'Pipeline', href: '/' },
                      { label: 'Contacts', href: '/contacts' },
                    ],
                  },
                ],
              },
            ],
          },
          {
            type: 'container' as const,
            props: {
              id: 'shell-inset',
              className: 'flex min-w-0 flex-1 flex-col overflow-y-auto',
            },
            children: [
              {
                type: 'container' as const,
                props: { className: 'flex h-[2000px] flex-none flex-col justify-between p-4' },
                children: [
                  {
                    type: 'text' as const,
                    element: 'h1' as const,
                    content: 'Pipeline',
                  },
                  {
                    type: 'text' as const,
                    element: 'p' as const,
                    props: { id: 'last-deal' },
                    content: 'Kestrel pilot — closing next week',
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  },
]

test(
  'APP-BADGE-014: with placement footer, a page laid out as a window-high sidebar shell keeps one scroll — the inset — and the badge closes the inset without overlapping content',
  { tag: ['@spec', '@domain:schema'] },
  async ({ page, startServerWithSchema }) => {
    // GIVEN: an app asking for the footer placement, whose page is a sidebar
    // beside an inset that scrolls on its own
    await startServerWithSchema(
      { name: 'badge-shell-app', badge: { placement: 'footer' }, pages: shellPages },
      { useDatabase: false }
    )
    await page.setViewportSize({ width: 1280, height: 800 })

    // WHEN: the user opens the page
    await page.goto('/')
    const badge = page.getByTestId('sovrium-badge')
    await expect(badge).toBeAttached()
    await expect(page.getByRole('heading', { name: 'Pipeline' })).toBeVisible()

    // THEN: the document itself does not scroll — the shell fills the window
    // and nothing is drawn below it
    const documentScroll = await page.evaluate(() => {
      const root = document.scrollingElement ?? document.documentElement
      return { scrollHeight: root.scrollHeight, windowHeight: window.innerHeight }
    })
    expect(
      documentScroll.scrollHeight,
      'the footer badge must not add a page scroll below the shell'
    ).toBeLessThanOrEqual(documentScroll.windowHeight)

    // AND (control): the sidebar column still spans the whole window
    const sidebar = await page.locator('#shell-sidebar').boundingBox()
    expect(sidebar?.height).toBe(800)

    // AND: the badge is still a line in the document flow, and no <footer> element
    const placed = await badge.evaluate((el) => ({
      inFooter: el.closest('footer') !== null,
      position: window.getComputedStyle(el).position,
    }))
    expect(placed.inFooter, 'the badge line must not be a second <footer> element').toBe(false)
    expect(['static', 'relative']).toContain(placed.position)

    // WHEN: the user scrolls the inset to its end
    await page.locator('#shell-inset').evaluate((inset) => {
      inset.scrollTop = inset.scrollHeight
    })

    // THEN: the badge is visible inside the window, below the last content of
    // the inset, sharing no pixel with it
    await expect(badge).toBeInViewport()
    const badgeBox = await badge.boundingBox()
    const lastBox = await page.locator('#last-deal').boundingBox()
    expect(badgeBox).not.toBeNull()
    expect(lastBox).not.toBeNull()
    if (badgeBox && lastBox) {
      expect(badgeBox.y).toBeGreaterThanOrEqual(lastBox.y + lastBox.height)
      expect(badgeBox.y + badgeBox.height).toBeLessThanOrEqual(800)
    }
  }
)

// ----------------------------------------------------------------------------
// The same shell, written once and placed by reference (APP-BADGE-015)
//
// An app whose pages share one shell writes it once, as an `app.components` template whose inset
// holds the `$children` slot, and each page places it with `$ref`, passing its own content as
// `children`. The shell is recognised there exactly as when it is written inline on the page. The
// fixture is APP-BADGE-014's shell, moved into a template, its inset content passed through the
// slot.
// ----------------------------------------------------------------------------

const [inlineShell] = shellPages[0]!.components
const [shellSidebar, shellInset] = inlineShell!.children

const referencedShellApp = {
  name: 'badge-shared-shell-app',
  badge: { placement: 'footer' as const },
  components: [
    {
      name: 'app-shell',
      type: 'container' as const,
      props: inlineShell!.props,
      children: [shellSidebar!, { ...shellInset!, children: '$children' }],
    },
  ],
  pages: [
    {
      name: 'pipeline',
      path: '/',
      components: [{ $ref: 'app-shell', children: shellInset!.children }],
    },
  ],
}

test(
  'APP-BADGE-015: with placement footer, a window-high sidebar shell placed from a shared template by $ref keeps one scroll, the badge closing its inset as it does for an inline shell',
  { tag: ['@spec', '@domain:schema'] },
  async ({ page, startServerWithSchema }) => {
    // GIVEN: an app asking for the footer placement, whose page places the
    // shared `app-shell` template — a sidebar beside an inset that scrolls on
    // its own — by reference, its own content passed into the inset's slot
    await startServerWithSchema(referencedShellApp, { useDatabase: false })
    await page.setViewportSize({ width: 1280, height: 800 })

    // WHEN: the user opens the page
    await page.goto('/')
    const badge = page.getByTestId('sovrium-badge')
    await expect(badge).toBeAttached()
    await expect(page.getByRole('heading', { name: 'Pipeline' })).toBeVisible()

    // AND (control): the referenced shell is drawn, and spans the whole window
    await expect(page.getByTestId('component-app-shell')).toBeVisible()
    const sidebar = await page.locator('#shell-sidebar').boundingBox()
    expect(sidebar?.height).toBe(800)

    // THEN: the document itself does not scroll — nothing is drawn below the shell
    const documentScroll = await page.evaluate(() => {
      const root = document.scrollingElement ?? document.documentElement
      return { scrollHeight: root.scrollHeight, windowHeight: window.innerHeight }
    })
    expect(
      documentScroll.scrollHeight,
      'the footer badge must not add a page scroll below a referenced shell'
    ).toBeLessThanOrEqual(documentScroll.windowHeight)

    // AND: the badge's footer line sits inside the shell's scrolling inset, and
    // is no <footer> element of its own
    const placed = await badge.evaluate((el) => ({
      inFooter: el.closest('footer') !== null,
      inInset: el.closest('#shell-inset') !== null,
    }))
    expect(placed.inFooter, 'the badge line must not be a second <footer> element').toBe(false)
    expect(placed.inInset, 'the footer line must close the referenced shell inset').toBe(true)

    // WHEN: the user scrolls the inset to its end
    await page.locator('#shell-inset').evaluate((inset) => {
      inset.scrollTop = inset.scrollHeight
    })

    // THEN: the badge is visible inside the window, below the inset's last
    // content, sharing no pixel with it
    await expect(badge).toBeInViewport()
    const badgeBox = await badge.boundingBox()
    const lastBox = await page.locator('#last-deal').boundingBox()
    expect(badgeBox).not.toBeNull()
    expect(lastBox).not.toBeNull()
    if (badgeBox && lastBox) {
      expect(badgeBox.y).toBeGreaterThanOrEqual(lastBox.y + lastBox.height)
      expect(badgeBox.y + badgeBox.height).toBeLessThanOrEqual(800)
    }
  }
)

test(
  'APP-BADGE-011: should refuse an unknown badge placement and name the placement property',
  { tag: ['@spec', '@domain:schema'] },
  async () => {
    // GIVEN: a config asking for a placement that does not exist. Written as
    // YAML on disk because the typed config cannot even express it.
    const configPath = await createTempConfigFile(
      ['name: badge-unknown-placement-app', 'badge:', '  placement: sidebar', ''].join('\n'),
      'yaml'
    )

    try {
      // WHEN: the config is validated
      const result = await captureCliCommand('validate', [configPath])

      // THEN: it is refused, and the report locates the offending property and
      // names the value the author wrote
      expect(result.exitCode).toBe(1)
      expect(result.stderr).toContain('Validation failed')
      expect(result.stderr).toMatch(/\bbadge\b[\s\S]*\bplacement\b/)
      expect(result.stderr).toContain('sidebar')
    } finally {
      await cleanupTempConfigFile(configPath)
    }
  }
)

// ============================================================================
// THE TOAST REGION AND THE BADGE
//
// The floating badge is pinned bottom-right, and so is the toast region. On app pages and on hosted
// form pages, the region rises above the badge when the badge is there, and stays in its corner
// when it is not. Measured through bounding boxes, on the toast itself.
// ============================================================================

type Box = {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

const overlaps = (a: Box, b: Box): boolean =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

/** An app page whose Check status button answers with a success toast. */
const statusPageApp = (badge: false | undefined) => ({
  name: 'status-page-app',
  badge,
  pages: [
    {
      name: 'status',
      path: '/',
      meta: { lang: 'en-US', title: 'Status', description: 'Service status' },
      components: [
        {
          type: 'button',
          content: 'Check status',
          props: { id: 'check-status' },
          action: {
            type: 'fetch' as const,
            url: '/api/health',
            method: 'GET' as const,
            onSuccess: {
              type: 'toast' as const,
              variant: 'success' as const,
              message: 'All systems running',
            },
          },
        },
      ],
    },
  ],
})

/** A feedback form whose submission answers with a success toast. */
const feedbackFormApp = {
  name: 'feedback-form-app',
  badge: undefined,
  tables: [
    {
      id: 1,
      name: 'feedback',
      fields: [{ id: 1, name: 'message', type: 'long-text' as const, required: true }],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  forms: [
    {
      id: 1,
      name: 'feedback',
      title: 'Tell us what you think',
      submitTo: { table: 'feedback' },
      fields: [
        { kind: 'table-field' as const, column: 'message', label: 'Your feedback', required: true },
      ],
      onSuccess: { type: 'toast' as const, message: 'Thanks for your feedback' },
    },
  ],
}

/** The box of the visible toast reading `text`. */
async function toastBox(page: Page, text: string): Promise<Box> {
  const toast = page.locator('[data-sonner-toaster] [data-toast]', { hasText: text })
  await expect(toast).toBeVisible()
  const box = await toast.boundingBox()
  expect(box, 'the toast is drawn').not.toBeNull()
  return box as Box
}

test(
  'APP-BADGE-012: a toast on an app page rises above the floating badge and stays in the bottom-right corner, and without a badge it keeps its place',
  { tag: ['@spec', '@domain:schema'] },
  async ({ page, startServerWithSchema }) => {
    // GIVEN: an app page with the floating badge, whose button answers with a toast
    await startServerWithSchema(statusPageApp(undefined), { useDatabase: false })
    await page.goto('/')
    const badge = page.getByTestId('sovrium-badge')
    await expect(badge).toBeVisible()
    const badgeBox = (await badge.boundingBox()) as Box

    // WHEN: the visitor presses the button and the toast appears
    await page.getByRole('button', { name: 'Check status' }).click()
    const withBadge = await toastBox(page, 'All systems running')

    // THEN: the toast does not cover the badge, and sits above it
    expect(overlaps(withBadge, badgeBox)).toBe(false)
    expect(withBadge.y + withBadge.height).toBeLessThanOrEqual(badgeBox.y)

    // AND: it is still the bottom-right toast: its right edge near the badge's
    expect(
      Math.abs(withBadge.x + withBadge.width - (badgeBox.x + badgeBox.width))
    ).toBeLessThanOrEqual(16)

    // GIVEN (control): the same page with the badge removed
    await startServerWithSchema(statusPageApp(false), { useDatabase: false })
    await page.goto('/')
    await expect(badge).toHaveCount(0)

    // WHEN: the toast appears
    await page.getByRole('button', { name: 'Check status' }).click()
    const withoutBadge = await toastBox(page, 'All systems running')

    // THEN: it keeps its place near the bottom edge, lower than it sat above the badge
    const viewport = page.viewportSize()
    expect(viewport).not.toBeNull()
    expect((viewport?.height ?? 0) - (withoutBadge.y + withoutBadge.height)).toBeLessThanOrEqual(24)
    expect(withoutBadge.y).toBeGreaterThan(withBadge.y)
  }
)

test(
  'APP-BADGE-013: the success toast of a hosted form page does not cover the floating badge',
  { tag: ['@spec', '@domain:schema'] },
  async ({ page, startServerWithSchema }) => {
    // GIVEN: a hosted feedback form, on an app showing the floating badge
    await startServerWithSchema(feedbackFormApp)
    await page.goto('/forms/feedback')
    const badge = page.getByTestId('sovrium-badge')
    await expect(badge).toBeVisible()
    const badgeBox = (await badge.boundingBox()) as Box

    // WHEN: a visitor sends their feedback
    await page.getByLabel('Your feedback').fill('The new invoice export saves me an hour a week.')
    await page.getByRole('button', { name: /submit/i }).click()

    // THEN: the success toast appears above the badge, not over it
    const toast = await toastBox(page, 'Thanks for your feedback')
    expect(overlaps(toast, badgeBox)).toBe(false)
    expect(toast.y + toast.height).toBeLessThanOrEqual(badgeBox.y)
  }
)

// ============================================================================
// REGRESSION TEST (@regression)
// ONE OPTIMIZED test verifying components work together efficiently
// Generated from 8 @spec tests - see individual @spec tests for exhaustive criteria
// Multi-server strategy: badge polarity configs (omitted / true / false) and
// the /_admin scenario require distinct server configurations.
// ============================================================================

test(
  'APP-BADGE-REGRESSION: user can complete full badge workflow',
  { tag: ['@regression', '@domain:schema'] },
  async ({ page, startServerWithSchema, signIn }) => {
    test.setTimeout(60_000)

    // Server 1: badge explicitly enabled — covers explicit ON, link attributes,
    // dark-theme adaptation, and error-page presence
    await startServerWithSchema(
      { name: 'badge-regression-app', badge: true },
      { useDatabase: false }
    )
    await page.goto('/')

    await test.step('APP-BADGE-002: Display badge when explicitly enabled with badge: true', async () => {
      const badge = page.getByTestId('sovrium-badge')
      await expect(badge).toBeVisible()
      await expect(badge).toHaveText('Built with Sovrium')
    })

    await test.step('APP-BADGE-005: Link to sovrium.com as dofollow link with safe attributes', async () => {
      const badge = page.getByTestId('sovrium-badge')
      await expect(badge).toHaveAttribute('href', 'https://sovrium.com?ref=badge')
      await expect(badge).toHaveAttribute('target', '_blank')
      await expect(badge).toHaveAttribute('rel', 'noopener')
      await expect(badge).not.toHaveAttribute('rel', /nofollow/)
    })

    await test.step('APP-BADGE-008: Remain visible and contrast-adapted in dark theme', async () => {
      const badge = page.getByTestId('sovrium-badge')
      const lightBackground = await badge.evaluate(
        (el) => window.getComputedStyle(el).backgroundColor
      )
      await page.evaluate(() => document.documentElement.classList.add('dark'))
      await expect(badge).toBeVisible()
      await expect
        .poll(async () => badge.evaluate((el) => window.getComputedStyle(el).backgroundColor))
        .not.toBe(lightBackground)
    })

    await test.step('APP-BADGE-006: Display badge on the 404 error page', async () => {
      await page.goto('/this-page-does-not-exist')
      const badge = page.getByTestId('sovrium-badge')
      await expect(badge).toBeVisible()
      await expect(badge).toHaveAttribute('href', 'https://sovrium.com?ref=badge')
    })

    // Server 2: badge property omitted — TRUE default-ON coverage
    await test.step('APP-BADGE-001: Display badge by default when badge property is omitted', async () => {
      await startServerWithSchema(
        { name: 'badge-regression-default-app', badge: undefined },
        { useDatabase: false }
      )
      await page.goto('/')
      const badge = page.getByTestId('sovrium-badge')
      await expect(badge).toBeVisible()
      await expect(page.getByRole('link', { name: 'Built with Sovrium' })).toBeVisible()
      const position = await badge.evaluate((el) => window.getComputedStyle(el).position)
      expect(position).toBe('fixed')
    })

    // Server 3: badge removed — one-line opt-out
    await test.step('APP-BADGE-003: Remove badge entirely with badge: false', async () => {
      await startServerWithSchema(
        { name: 'badge-regression-off-app', badge: false },
        { useDatabase: false }
      )
      await page.goto('/')
      await expect(page.getByTestId('sovrium-badge')).toHaveCount(0)
    })

    // Server 4: bilingual app — locale-following label
    await test.step('APP-BADGE-004: Translate badge label following the page active locale', async () => {
      await startServerWithSchema(
        {
          name: 'badge-regression-i18n-app',
          badge: true,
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
              meta: { title: 'Home' },
              components: [
                {
                  type: 'text',
                  element: 'h1',
                  content: 'Welcome',
                  i18n: { fr: { content: 'Bienvenue' } },
                },
              ],
            },
          ],
        },
        { useDatabase: false }
      )
      await page.goto('/')
      await expect(page.getByTestId('sovrium-badge')).toHaveText('Built with Sovrium')
      await page.goto('/fr/')
      await expect(page.getByTestId('sovrium-badge')).toHaveText('Construit avec Sovrium')
    })

    // Server 5: authenticated admin — operator-console exemption
    await test.step('APP-BADGE-007: Never display badge on the /_admin operator console', async () => {
      const admin = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Badge Admin' }
      await startServerWithSchema(
        {
          name: 'badge-regression-admin-app',
          badge: true,
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [{ name: 'contacts', fields: [{ name: 'email', type: 'single-line-text' }] }],
        },
        { adminBootstrap: admin }
      )
      await signIn({ email: admin.email, password: admin.password })
      await page.goto('/')
      await expect(page.getByTestId('sovrium-badge')).toBeVisible()
      await page.goto('/_admin')
      await expect(page.getByTestId('admin-sidebar')).toBeVisible()
      await expect(page.getByTestId('sovrium-badge')).toHaveCount(0)
    })

    // ── Story: APP-BADGE-PLACEMENT-REGRESSION ──
    {
      await test.step('APP-BADGE-PLACEMENT-REGRESSION: user can choose where the badge sits — APP-BADGE-009: Render the badge as a footer line after main, outside any footer element, without overlapping content', async () => {
        await startServerWithSchema(
          {
            name: 'badge-placement-footer-app',
            badge: { placement: 'footer' },
            pages: placementPages,
          },
          { freshDatabase: true, useDatabase: false }
        )
        await page.goto('/')
        const badge = page.getByTestId('sovrium-badge')
        await expect(badge).toBeVisible()
        const layout = await badge.evaluate((el) => {
          const main = document.querySelector('main')
          return {
            inFooter: el.closest('footer') !== null,
            followsMain:
              main !== null &&
              !main.contains(el) &&
              (main.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
            position: window.getComputedStyle(el).position,
          }
        })
        expect(layout.inFooter).toBe(false)
        expect(layout.followsMain).toBe(true)
        expect(['static', 'relative']).toContain(layout.position)
        const badgeBox = await badge.boundingBox()
        const buttonBox = await page.getByRole('button', { name: 'Send my request' }).boundingBox()
        expect(badgeBox).not.toBeNull()
        expect(buttonBox).not.toBeNull()
        if (badgeBox && buttonBox) {
          expect(boxesIntersect(badgeBox, buttonBox)).toBe(false)
        }
      })

      await test.step('APP-BADGE-010: Keep the badge pinned bottom-right when placement is floating', async () => {
        await startServerWithSchema(
          {
            name: 'badge-placement-floating-app',
            badge: { placement: 'floating' },
            pages: placementPages,
          },
          { useDatabase: false }
        )
        await page.goto('/')
        const badge = page.getByTestId('sovrium-badge')
        await expect(badge).toBeVisible()
        const position = await badge.evaluate((el) => window.getComputedStyle(el).position)
        expect(position).toBe('fixed')
        await expect(page.locator('footer [data-testid="sovrium-badge"]')).toHaveCount(0)
      })

      await test.step('APP-BADGE-011: Refuse an unknown badge placement and name the placement property', async () => {
        const configPath = await createTempConfigFile(
          ['name: badge-unknown-placement-app', 'badge:', '  placement: sidebar', ''].join('\n'),
          'yaml'
        )
        try {
          const result = await captureCliCommand('validate', [configPath])
          expect(result.exitCode).toBe(1)
          expect(result.stderr).toMatch(/\bbadge\b[\s\S]*\bplacement\b/)
          expect(result.stderr).toContain('sidebar')
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })
    }

    await test.step('APP-BADGE-TOAST-REGRESSION + APP-BADGE-012: an app page toast rises above the badge, and keeps its place without one', async () => {
      await startServerWithSchema(statusPageApp(undefined), { useDatabase: false })
      await page.goto('/')
      const badgeBox = (await page.getByTestId('sovrium-badge').boundingBox()) as Box
      await page.getByRole('button', { name: 'Check status' }).click()
      const withBadge = await toastBox(page, 'All systems running')
      expect(overlaps(withBadge, badgeBox)).toBe(false)
      await startServerWithSchema(statusPageApp(false), { useDatabase: false })
      await page.goto('/')
      await page.getByRole('button', { name: 'Check status' }).click()
      const withoutBadge = await toastBox(page, 'All systems running')
      expect(withoutBadge.y).toBeGreaterThan(withBadge.y)
    })

    await test.step('APP-BADGE-013: a hosted form success toast does not cover the badge', async () => {
      await startServerWithSchema(feedbackFormApp, { freshDatabase: true })
      await page.goto('/forms/feedback')
      const badgeBox = (await page.getByTestId('sovrium-badge').boundingBox()) as Box
      await page.getByLabel('Your feedback').fill('The new invoice export saves me an hour a week.')
      await page.getByRole('button', { name: /submit/i }).click()
      const toast = await toastBox(page, 'Thanks for your feedback')
      expect(overlaps(toast, badgeBox)).toBe(false)
    })

    await test.step('APP-BADGE-014: a footer badge inside a window-high sidebar shell adds no page scroll and closes the inset', async () => {
      await startServerWithSchema(
        { name: 'badge-shell-app', badge: { placement: 'footer' }, pages: shellPages },
        { useDatabase: false }
      )
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/')
      const badge = page.getByTestId('sovrium-badge')
      await expect(badge).toBeAttached()
      const scrollHeight = await page.evaluate(
        () => (document.scrollingElement ?? document.documentElement).scrollHeight
      )
      expect(scrollHeight).toBeLessThanOrEqual(800)
      await page.locator('#shell-inset').evaluate((inset) => {
        inset.scrollTop = inset.scrollHeight
      })
      await expect(badge).toBeInViewport()
    })

    await test.step('APP-BADGE-015: the same shell placed from a shared template by $ref keeps one scroll too', async () => {
      await startServerWithSchema(referencedShellApp, { useDatabase: false })
      await page.goto('/')
      const badge = page.getByTestId('sovrium-badge')
      await expect(page.getByTestId('component-app-shell')).toBeVisible()
      const scrollHeight = await page.evaluate(
        () => (document.scrollingElement ?? document.documentElement).scrollHeight
      )
      expect(scrollHeight).toBeLessThanOrEqual(800)
      expect(await badge.evaluate((el) => el.closest('#shell-inset') !== null)).toBe(true)
    })
  }
)
