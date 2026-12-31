/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, emptyAppTables } from '@/specs/fixtures'
import type { Browser, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for `items[].children` / `items[].source` — a sidebar entry that
 * expands into sub-entries.
 *
 * Source: src/domain/models/app/pages/components/component-types/layout/sidebar.ts
 * Source: src/domain/models/app/pages/sidebar-nav-validation.ts
 * Source: src/presentation/render/registry/sidebar-groups.tsx
 *
 * A destination whose contents are themselves navigable — a Records page over
 * many tables, a Files page over many buckets — otherwise costs a second click
 * and a full page load just to find out what is under it. Expanding in place is
 * what lets a reader see and reach the object they want from where they already
 * are.
 *
 * Two kinds of child list, and the entry declares which. `children` is a KNOWN
 * set, rendered with no fetch at all — so it has no spinner, no empty state and
 * no dependency on an endpoint that need not exist. `source` is DATA the config
 * cannot enumerate, fetched on FIRST expand, with the three states a fetch has.
 * Declaring both is refused: the authored-plus-fetched pairing belongs to a
 * GROUP, which already supports it.
 *
 * The affordances are what make this navigation rather than decoration: a
 * `button aria-expanded` the keyboard can reach, an `aria-controls` naming the
 * list it governs, a name that says WHICH entry is being expanded, and an entry
 * label that stays a real link to its own page throughout.
 */

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Sidebar Admin' }

/**
 * An agency whose sidebar lists every client, each opening onto its projects:
 * BOTH levels come from data, the children query filled from each client row.
 */
const clientProjectsApp = {
  name: 'agency-clients-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    { name: 'companies', fields: [{ name: 'name', type: 'single-line-text' as const }] },
    {
      name: 'projects',
      fields: [
        { name: 'name', type: 'single-line-text' as const },
        { name: 'company', type: 'single-line-text' as const },
      ],
    },
  ],
  pages: [
    {
      id: '1',
      name: 'home',
      path: '/',
      meta: { lang: 'en-US', title: 'Agency', description: 'Clients and their projects' },
      components: [
        {
          type: 'sidebar' as const,
          props: { id: 'agency-sidebar' },
          groups: [
            {
              label: 'Clients',
              source: {
                endpoint: '/api/tables/companies/records',
                rowsKey: 'records',
                labelKey: 'name',
                hrefTemplate: '/clients/{name}',
                childrenSource: {
                  endpoint: '/api/tables/projects/records',
                  rowsKey: 'records',
                  query: { filter: 'company:{name}' },
                  labelKey: 'name',
                  hrefTemplate: '/projects/{name}',
                },
              },
            },
          ],
        },
      ],
    },
  ],
}

/** A disclosure over a KNOWN set of pages — the design-console shape. */
const authoredApp = {
  name: 'sidebar-authored-disclosure-app',
  pages: [
    {
      id: 'shell',
      name: 'shell',
      path: '/',
      meta: { lang: 'en-US', title: 'Shell', description: 'Sidebar with authored disclosures' },
      components: [
        {
          type: 'sidebar',
          props: { id: 'app-sidebar' },
          groups: [
            {
              label: 'Data',
              items: [
                {
                  label: 'Reports',
                  href: '/reports',
                  children: [
                    { label: 'Monthly', href: '/reports/monthly' },
                    { label: 'Quarterly', href: '/reports/quarterly' },
                  ],
                },
                {
                  label: 'Settings',
                  href: '/settings',
                  defaultExpanded: true,
                  expandLabel: 'Ouvrir {label}',
                  collapseLabel: 'Fermer {label}',
                  children: [{ label: 'Profile', href: '/settings/profile' }],
                },
              ],
            },
          ],
        },
      ],
    },
  ],
} as const

/**
 * A disclosure over DATA. `products` has rows, `empties` has none, and `ghost`
 * is a table that does not exist — the three states a fetched list can be in,
 * each reached by a real endpoint rather than by a mock.
 */
const fetchedApp = {
  name: 'sidebar-fetched-disclosure-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    { name: 'products', fields: [{ name: 'name', type: 'single-line-text' }] },
    { name: 'empties', fields: [{ name: 'name', type: 'single-line-text' }] },
  ],
  pages: [
    {
      id: 'shell',
      name: 'shell',
      path: '/',
      meta: { lang: 'en-US', title: 'Shell', description: 'Sidebar with fetched disclosures' },
      components: [
        {
          type: 'sidebar',
          props: { id: 'app-sidebar' },
          groups: [
            {
              label: 'Data',
              items: [
                {
                  label: 'Products',
                  href: '/products',
                  source: {
                    endpoint: '/api/tables/products/records',
                    rowsKey: 'records',
                    labelKey: 'name',
                    hrefTemplate: '/products/{name}',
                  },
                },
                {
                  label: 'Empties',
                  href: '/empties',
                  source: {
                    endpoint: '/api/tables/empties/records',
                    rowsKey: 'records',
                    labelKey: 'name',
                    hrefTemplate: '/empties/{name}',
                    emptyLabel: 'Nothing here yet.',
                  },
                },
                {
                  label: 'Ghosts',
                  href: '/ghosts',
                  source: {
                    endpoint: '/api/tables/ghost/records',
                    rowsKey: 'records',
                    labelKey: 'name',
                    hrefTemplate: '/ghosts/{name}',
                    errorLabel: 'That list is unavailable.',
                  },
                },
              ],
            },
          ],
        },
      ],
    },
  ],
} as const

/**
 * The one sidebar both pages of {@link currentSectionApp} render, so the only
 * variable between the assertions is the REQUEST PATH.
 */
const SIDEBAR_WITH_SECTION = {
  type: 'sidebar',
  props: { id: 'app-sidebar' },
  groups: [
    {
      label: 'Data',
      items: [
        { label: 'Home', href: '/' },
        {
          label: 'Records',
          href: '/tables',
          activeMatch: 'prefix',
          children: [
            { label: 'Clients', href: '/tables/clients' },
            { label: 'Orders', href: '/tables/orders' },
          ],
        },
        {
          label: 'Reports',
          href: '/reports',
          children: [{ label: 'Monthly', href: '/reports/monthly' }],
        },
      ],
    },
  ],
} as const

const currentSectionApp = {
  name: 'sidebar-current-section-app',
  pages: [
    {
      id: 'home',
      name: 'home',
      path: '/',
      meta: { lang: 'en-US', title: 'Home', description: 'Home' },
      components: [SIDEBAR_WITH_SECTION],
    },
    {
      id: 'clients',
      name: 'clients',
      path: '/tables/clients',
      meta: { lang: 'en-US', title: 'Clients', description: 'One table' },
      components: [SIDEBAR_WITH_SECTION],
    },
  ],
} as const

/**
 * A THIRD level, ungated, under a disclosure that starts open.
 *
 * `defaultExpanded` rather than a current-section match, so the level below is
 * on screen at `/` and the assertions below vary only in what they look at.
 * Gating is the NEXT spec's variable and is deliberately absent here, so a
 * failure in one cannot be read as a failure in the other.
 */
const nestedApp = {
  name: 'sidebar-nested-level-app',
  pages: [
    {
      id: 'shell',
      name: 'shell',
      path: '/',
      meta: { lang: 'en-US', title: 'Shell', description: 'Sidebar with a third level' },
      components: [
        {
          type: 'sidebar',
          props: { id: 'app-sidebar' },
          groups: [
            {
              label: 'System',
              items: [
                {
                  label: 'Design',
                  href: '/design',
                  defaultExpanded: true,
                  children: [
                    {
                      label: 'UI kit',
                      href: '/design/ui-kit',
                      childrenProps: { 'data-testid': 'ui-kit-categories' },
                      children: [
                        { label: 'Interactive', href: '/design/ui-kit?category=interactive' },
                        { label: 'Layout', href: '/design/ui-kit?category=layout' },
                      ],
                    },
                    { label: 'Brand', href: '/design/brand' },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
  ],
} as const

/**
 * The one sidebar every page of {@link scopedApp} renders, so the only variable
 * across the three probes is the REQUEST PATH.
 *
 * Two gates at two different levels: `Tokens` is a top-level entry scoped to
 * `/design`, and the two kit categories are third-level rows scoped one segment
 * deeper. `Brand` carries no gate at all and is the positive control — without
 * it, "the categories are absent" is satisfied by a sidebar that failed to
 * render.
 */
const SCOPED_SIDEBAR = {
  type: 'sidebar',
  props: { id: 'app-sidebar' },
  groups: [
    {
      label: 'System',
      items: [
        { label: 'Tokens', href: '/design/tokens', showWhen: { section: '/design' } },
        {
          label: 'Design',
          href: '/design',
          defaultExpanded: true,
          children: [
            {
              label: 'UI kit',
              href: '/design/ui-kit',
              childrenProps: { 'data-testid': 'ui-kit-categories' },
              children: [
                {
                  label: 'Interactive',
                  href: '/design/ui-kit?category=interactive',
                  showWhen: { section: '/design/ui-kit' },
                },
                {
                  label: 'Layout',
                  href: '/design/ui-kit?category=layout',
                  showWhen: { section: '/design/ui-kit' },
                },
              ],
            },
            { label: 'Brand', href: '/design/brand' },
          ],
        },
      ],
    },
  ],
} as const

const scopedApp = {
  name: 'sidebar-scoped-entries-app',
  pages: [
    {
      id: 'home',
      name: 'home',
      path: '/',
      meta: { lang: 'en-US', title: 'Home', description: 'Outside every section' },
      components: [SCOPED_SIDEBAR],
    },
    {
      id: 'kit',
      name: 'kit',
      path: '/design/ui-kit',
      meta: { lang: 'en-US', title: 'UI kit', description: 'The gated section itself' },
      components: [SCOPED_SIDEBAR],
    },
    {
      id: 'type',
      name: 'type',
      path: '/design/ui-kit/button',
      meta: { lang: 'en-US', title: 'Button', description: 'One segment under it' },
      components: [SCOPED_SIDEBAR],
    },
  ],
} as const

/**
 * A third level whose rows are FILTERS of one page — they differ only by query.
 *
 * The shape the design-system console's UI kit has, and the one `-013` holds: twelve categories all
 * pointing at `/kit`, told apart by `?category=`.
 */
const FILTER_SIDEBAR = {
  type: 'sidebar',
  props: { id: 'app-sidebar' },
  groups: [
    {
      label: 'System',
      items: [
        { label: 'Home', href: '/' },
        {
          label: 'Design',
          href: '/kit',
          activeMatch: 'prefix',
          defaultExpanded: true,
          children: [
            {
              label: 'UI kit',
              href: '/kit',
              children: [
                { label: 'Interactive', href: '/kit?category=interactive' },
                { label: 'Layout', href: '/kit?category=layout' },
              ],
            },
          ],
        },
      ],
    },
  ],
} as const

const filterApp = {
  name: 'sidebar-query-filter-app',
  pages: [
    {
      id: 'home',
      name: 'home',
      path: '/',
      meta: { lang: 'en-US', title: 'Home', description: 'Home' },
      components: [FILTER_SIDEBAR],
    },
    {
      id: 'kit',
      name: 'kit',
      path: '/kit',
      meta: { lang: 'en-US', title: 'Kit', description: 'One page, filtered by query' },
      query: { category: { default: 'interactive', enum: ['interactive', 'layout'] } },
      components: [FILTER_SIDEBAR],
    },
  ],
} as const

/** A page carrying one sidebar, so a refusal case is one object rather than five lines. */
const withGroups = (name: string, groups: unknown) => ({
  name,
  pages: [
    {
      id: 'shell',
      name: 'shell',
      path: '/',
      meta: { lang: 'en-US', title: 'Shell', description: 'Shell' },
      components: [{ type: 'sidebar', props: { id: 'app-sidebar' }, groups }],
    },
  ],
})

/**
 * The open `Settings` disclosure of {@link authoredApp}, named with shadcn/ui's
 * Sidebar parts: `sidebar-menu-action` on the chevron toggle beside the entry's
 * link, `sidebar-menu-sub` on the nested list it governs, `sidebar-menu-sub-item`
 * on its one item and `sidebar-menu-sub-button` on the `Profile` link.
 */
async function expectOpenSettingsAnatomy(page: Page): Promise<void> {
  const toggle = page.getByRole('button', { name: 'Fermer Settings' })
  await expect(toggle).toHaveAttribute('data-slot', 'sidebar-menu-action')
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')

  const list = page
    .locator('ul[data-slot="sidebar-menu-sub"]')
    .filter({ has: page.getByRole('link', { name: 'Profile' }) })
  await expect(list).toHaveCount(1)
  await expect(list.locator('li[data-slot="sidebar-menu-sub-item"]')).toHaveCount(1)
  await expect(list.getByRole('link', { name: 'Profile' })).toHaveAttribute(
    'data-slot',
    'sidebar-menu-sub-button'
  )
}

/**
 * The disclosure anatomy, read twice on {@link authoredApp}: in the page the
 * server sends, through a context that runs no script, and in the live page
 * once both disclosure islands have mounted, where the reader then opens
 * `Reports` and its two children arrive under the same names. Reading both
 * halves is the point: the island re-renders the list, so a server-only or an
 * island-only port passes one half and fails the other.
 */
async function expectDisclosureAnatomy(page: Page, browser: Browser): Promise<void> {
  await page.goto('/')

  const noScript = await browser.newContext({ javaScriptEnabled: false })
  try {
    const served = await noScript.newPage()
    await served.goto(page.url())
    await expectOpenSettingsAnatomy(served)
  } finally {
    await noScript.close()
  }

  await expect(page.locator('[data-island="sidebar-disclosure"][data-island-ready]')).toHaveCount(2)
  await expectOpenSettingsAnatomy(page)

  await expect(page.getByRole('button', { name: 'Expand Reports' })).toHaveAttribute(
    'data-slot',
    'sidebar-menu-action'
  )
  await page.getByRole('button', { name: 'Expand Reports' }).click()
  await expect(page.getByRole('button', { name: 'Collapse Reports' })).toHaveAttribute(
    'data-slot',
    'sidebar-menu-action'
  )
  const reports = page
    .locator('ul[data-slot="sidebar-menu-sub"]')
    .filter({ has: page.getByRole('link', { name: 'Monthly' }) })
  await expect(reports).toHaveCount(1)
  await expect(reports.locator('li[data-slot="sidebar-menu-sub-item"]')).toHaveCount(2)
  for (const name of ['Monthly', 'Quarterly']) {
    await expect(reports.getByRole('link', { name })).toHaveAttribute(
      'data-slot',
      'sidebar-menu-sub-button'
    )
  }
}

test.describe('US-PAGES-NAVIGATION-SIDEBAR-DISCLOSURE: Sidebar Entry Disclosure', () => {
  test(
    'APP-PAGES-SIDEBAR-DISCLOSURE-001: an entry with children renders a named toggle governing a shut list',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an entry declaring two authored children
      await startServerWithSchema(authoredApp)

      // WHEN: the page loads
      await page.goto('/')

      // THEN: the toggle says WHICH entry it expands. "Expand" alone is the same
      // name on every disclosure in the sidebar, which answers nothing.
      const toggle = page.getByRole('button', { name: 'Expand Reports' })
      await expect(toggle).toHaveAttribute('aria-expanded', 'false')

      // AND: it names the list it governs, so a screen reader can follow it
      await expect(toggle).toHaveAttribute('aria-controls', /.+/)

      // AND: the children are not reachable while it is shut
      await expect(page.getByRole('link', { name: 'Monthly' })).toHaveCount(0)
      await expect(page.getByRole('link', { name: 'Quarterly' })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-SIDEBAR-DISCLOSURE-002: opening the toggle reveals the children and renames the control',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a shut disclosure
      await startServerWithSchema(authoredApp)
      await page.goto('/')

      // WHEN: the reader opens it
      await page.getByRole('button', { name: 'Expand Reports' }).click()

      // THEN: the control now offers the opposite action rather than repeating
      // the one just taken
      const toggle = page.getByRole('button', { name: 'Collapse Reports' })
      await expect(toggle).toHaveAttribute('aria-expanded', 'true')

      // AND: each child is a real link carrying its declared href
      await expect(page.getByRole('link', { name: 'Monthly' })).toHaveAttribute(
        'href',
        '/reports/monthly'
      )
      await expect(page.getByRole('link', { name: 'Quarterly' })).toHaveAttribute(
        'href',
        '/reports/quarterly'
      )

      // AND: the list the toggle named is the one that appeared
      const listId = await toggle.getAttribute('aria-controls')
      await expect(page.locator(`#${listId}`).getByRole('link')).toHaveCount(2)
    }
  )

  test(
    'APP-PAGES-SIDEBAR-DISCLOSURE-003: the entry label stays a link to its own page while the toggle laid over its end expands it, and the two read as one row',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an expandable entry that is also a destination
      await startServerWithSchema(authoredApp)

      // WHEN: the page loads
      await page.goto('/')

      // THEN: the label is still a real link. Turning the whole row into a
      // toggle would make the destination unreachable — the reader could open
      // the list of its parts but never the page itself.
      await expect(page.getByRole('link', { name: 'Reports' })).toHaveAttribute('href', '/reports')

      // AND: the link and its toggle read as ONE row — the toggle sits over
      // the end of the link's box rather than beside it — yet stay two controls,
      // each reached by Tab on its own, the link first
      const link = page.getByRole('link', { name: 'Reports' })
      const toggle = page.getByRole('button', { name: 'Expand Reports' })
      const linkBox = await link.boundingBox()
      const toggleBox = await toggle.boundingBox()
      expect(linkBox && toggleBox, 'the row draws no link or no toggle').toBeTruthy()
      expect(toggleBox!.x, 'the toggle starts before the link').toBeGreaterThanOrEqual(linkBox!.x)
      expect(
        toggleBox!.x + toggleBox!.width,
        'the toggle sits beside the link instead of over its end'
      ).toBeLessThanOrEqual(linkBox!.x + linkBox!.width + 0.5)
      await link.focus()
      await expect(link).toBeFocused()
      await page.keyboard.press('Tab')
      await expect(toggle).toBeFocused()

      // AND: pointing at the toggle paints the whole row — the link's fill
      // changes too — so the reader sees one row lit, not a lit chevron
      // bolted beside an unlit link
      await page.mouse.move(0, 0)
      const resting = await link.evaluate((element) => getComputedStyle(element).backgroundColor)
      await toggle.hover()
      await expect
        .poll(() => link.evaluate((element) => getComputedStyle(element).backgroundColor))
        .not.toBe(resting)

      // AND: expanding does not consume the click meant for that link
      await toggle.click()
      await expect(page.getByRole('link', { name: 'Reports' })).toHaveAttribute('href', '/reports')
    }
  )

  test(
    'APP-PAGES-SIDEBAR-DISCLOSURE-004: defaultExpanded starts the disclosure open, with the declared toggle names',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an entry declaring defaultExpanded and translated toggle names
      await startServerWithSchema(authoredApp)

      // WHEN: the page loads
      await page.goto('/')

      // THEN: it is open on arrival, and the control speaks the declared words
      // with {label} filled from the entry — so a translated sidebar does not
      // have to accept an English toggle
      const toggle = page.getByRole('button', { name: 'Fermer Settings' })
      await expect(toggle).toHaveAttribute('aria-expanded', 'true')
      await expect(page.getByRole('link', { name: 'Profile' })).toHaveAttribute(
        'href',
        '/settings/profile'
      )

      // AND: shutting it offers the other declared name
      await toggle.click()
      await expect(page.getByRole('button', { name: 'Ouvrir Settings' })).toHaveAttribute(
        'aria-expanded',
        'false'
      )
    }
  )

  test(
    'APP-PAGES-SIDEBAR-DISCLOSURE-005: a fetched list is requested on FIRST expand, and only once',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: two product rows behind a fetched disclosure
      await startServerWithSchema(fetchedApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await executeQuery([
        "INSERT INTO products (name) VALUES ('anvil')",
        "INSERT INTO products (name) VALUES ('bolt')",
      ])

      const requests: string[] = []
      page.on('request', (request) => {
        if (request.url().includes('/api/tables/products/records')) requests.push(request.url())
      })

      // WHEN: the page loads and the reader has not opened anything
      await page.goto('/')
      await expect(page.getByRole('button', { name: 'Expand Products' })).toBeVisible()

      // THEN: nothing was fetched. A sidebar of ten disclosures must not cost
      // ten requests to a reader who opens none of them.
      expect(requests).toHaveLength(0)

      // WHEN: the reader opens it
      await page.getByRole('button', { name: 'Expand Products' }).click()

      // THEN: the rows arrive as links built from hrefTemplate
      await expect(page.getByRole('link', { name: 'anvil' })).toHaveAttribute(
        'href',
        '/products/anvil'
      )
      await expect(page.getByRole('link', { name: 'bolt' })).toBeVisible()
      expect(requests).toHaveLength(1)

      // WHEN: the reader shuts it and opens it again
      await page.getByRole('button', { name: 'Collapse Products' }).click()
      await page.getByRole('button', { name: 'Expand Products' }).click()

      // THEN: the list is painted from what was already loaded — re-opening a
      // disclosure is not a reason to ask the server again
      await expect(page.getByRole('link', { name: 'anvil' })).toBeVisible()
      expect(requests).toHaveLength(1)
    }
  )

  test(
    'APP-PAGES-SIDEBAR-DISCLOSURE-006: a fetched list says which of its three states it is in',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an app whose three disclosures reach a slow list, an empty table
      // and a table that does not exist
      await startServerWithSchema(fetchedApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.route('**/api/tables/products/records**', async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 1500))
        await route.continue()
      })
      await page.goto('/')

      // WHEN: the reader opens the slow one
      await page.getByRole('button', { name: 'Expand Products' }).click()

      // THEN: it says so. Silence after a click reads as a broken control, which
      // is why a disclosure has a loading state where a group's fetched entries
      // (which nobody asked for) do not.
      await expect(page.getByText('Loading…')).toBeVisible()

      // WHEN: the reader opens the one whose table is empty
      await page.getByRole('button', { name: 'Expand Empties' }).click()

      // THEN: the declared empty line, not an empty list the reader cannot
      // distinguish from a list still loading
      await expect(page.getByText('Nothing here yet.')).toBeVisible()

      // WHEN: the reader opens the one whose endpoint fails
      await page.getByRole('button', { name: 'Expand Ghosts' }).click()

      // THEN: the declared error line — and the sidebar around it still works
      await expect(page.getByText('That list is unavailable.')).toBeVisible()
      await expect(page.getByRole('link', { name: 'Products' })).toHaveAttribute(
        'href',
        '/products'
      )
    }
  )

  test(
    'APP-PAGES-SIDEBAR-DISCLOSURE-007: the disclosure of the current section is open on arrival, with its current child marked',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a Records entry matching by prefix, over two authored children
      await startServerWithSchema(currentSectionApp)

      // WHEN: the reader arrives INSIDE that section
      await page.goto('/tables/clients')

      // THEN: it is already open — an operator who deep-links into an object
      // should see its siblings without a second click, and the state is
      // resolved server-side so it holds before and without JavaScript
      await expect(page.getByRole('button', { name: 'Collapse Records' })).toHaveAttribute(
        'aria-expanded',
        'true'
      )
      await expect(page.getByRole('link', { name: 'Clients' })).toHaveAttribute(
        'aria-current',
        'page'
      )
      await expect(page.getByRole('link', { name: 'Orders' })).not.toHaveAttribute(
        'aria-current',
        'page'
      )

      // AND: an unrelated disclosure stays shut — being open is a statement
      // about where the reader IS, not a default
      await expect(page.getByRole('button', { name: 'Expand Reports' })).toHaveAttribute(
        'aria-expanded',
        'false'
      )

      // WHEN: the reader is outside the section
      await page.goto('/')

      // THEN: it is shut again
      await expect(page.getByRole('button', { name: 'Expand Records' })).toHaveAttribute(
        'aria-expanded',
        'false'
      )
    }
  )

  test(
    'APP-PAGES-SIDEBAR-DISCLOSURE-008: an entry declaring both children and source is refused at boot',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: an entry asking for a list that is half known and half
      // fetched — the fetched half has loading, error and empty states the
      // authored half must not inherit, and there is no defensible order
      const boot = startServerWithSchema(
        withGroups('sidebar-both-children-app', [
          {
            label: 'Data',
            items: [
              {
                label: 'Records',
                href: '/tables',
                children: [{ label: 'Clients', href: '/tables/clients' }],
                source: {
                  endpoint: '/api/tables/products/records',
                  rowsKey: 'records',
                  labelKey: 'name',
                  hrefTemplate: '/tables/{name}',
                },
              },
            ],
          },
        ])
      )

      // THEN: the app refuses to start, naming the entry and pointing at the
      // GROUP, which is where the authored-plus-fetched pairing already lives
      await expect(boot).rejects.toThrow(/"Records".*both children and source/s)
    }
  )

  test(
    'APP-PAGES-SIDEBAR-DISCLOSURE-009: a toggle name carrying no {label} placeholder is refused at boot',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: a fixed toggle name, which every disclosure in the sidebar
      // would share
      const boot = startServerWithSchema(
        withGroups('sidebar-fixed-toggle-name-app', [
          {
            label: 'Data',
            items: [
              {
                label: 'Records',
                href: '/tables',
                children: [{ label: 'Clients', href: '/tables/clients' }],
                expandLabel: 'Expand',
              },
            ],
          },
        ])
      )

      // THEN: the app refuses to start, naming the field and the placeholder
      await expect(boot).rejects.toThrow(/expandLabel.*\{label\}/s)
    }
  )

  test(
    'APP-PAGES-SIDEBAR-DISCLOSURE-010: a sub-entry renders its own children as an always-open list, with no second toggle',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a `UI kit` sub-entry declaring two leaf rows of its own
      await startServerWithSchema(nestedApp)

      // WHEN: the page loads with the parent disclosure open
      await page.goto('/')

      // THE POSITIVE CONTROL FIRST: the two levels above it are on screen. Without it, every clause
      // below is satisfied by a sidebar that rendered nothing at all.
      await expect(page.getByRole('link', { name: 'Design' })).toHaveAttribute('href', '/design')
      await expect(page.getByRole('link', { name: 'UI kit' })).toHaveAttribute(
        'href',
        '/design/ui-kit'
      )

      // THEN: the third level is there, each row a real link carrying its own
      // href — including the query string, which is what makes these rows a
      // filter of one page rather than six pages
      await expect(page.getByRole('link', { name: 'Interactive' })).toHaveAttribute(
        'href',
        '/design/ui-kit?category=interactive'
      )
      await expect(page.getByRole('link', { name: 'Layout' })).toHaveAttribute(
        'href',
        '/design/ui-kit?category=layout'
      )

      // AND: they are INSIDE the sub-entry's own list, not flattened up beside
      // it. `childrenProps` is the only way to name that list, and a build that
      // rendered the leaves as siblings of `UI kit` would pass a bare
      // link-exists check while destroying the structure.
      const nested = page.getByTestId('ui-kit-categories')
      await expect(nested).toHaveCount(1)
      await expect(nested.getByRole('link')).toHaveCount(2)

      // AND — NO SECOND TOGGLE, which is the rule this level is built on. A disclosure inside a
      // disclosure needs an accessible name that says which of two nestings it operates, and there
      // is no brief wording that does. So the sidebar carries exactly ONE expandable control: the
      // one of the entry itself.
      await expect(page.locator('#app-sidebar button[aria-expanded]')).toHaveCount(1)
      await expect(page.getByRole('button', { name: /UI kit/i })).toHaveCount(0)

      // AND: the ungated sibling at the second level is untouched — adding a
      // list to one sub-entry does not turn every sub-entry into a container
      await expect(page.getByRole('link', { name: 'Brand' })).toHaveAttribute(
        'href',
        '/design/brand'
      )
    }
  )

  test(
    'APP-PAGES-SIDEBAR-DISCLOSURE-011: showWhen removes an entry outside its section and renders it inside, at any level',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a top-level entry scoped to `/design` and two third-level rows
      // scoped to `/design/ui-kit`
      await startServerWithSchema(scopedApp)

      /** The ungated row that must be visible at every probe below. */
      const control = () => page.getByRole('link', { name: 'Brand' })

      // WHEN: the reader is outside both sections
      await page.goto('/')

      // THEN: the sidebar rendered — the control that makes the absences mean
      // something
      await expect(control(), 'the sidebar did not render at all').toHaveAttribute(
        'href',
        '/design/brand'
      )

      // AND: both gated levels are ABSENT FROM THE DOCUMENT, not hidden. A
      // navigation that ships every row and hides most of them is one whose
      // landmark, tab order and screen-reader reading all disagree with the
      // screen.
      for (const name of ['Tokens', 'Interactive', 'Layout']) {
        await expect(
          page.getByRole('link', { name }),
          `'${name}' is in the document outside its section`
        ).toHaveCount(0)
      }
      await expect(
        page.locator('#app-sidebar').getByText('Interactive', { exact: true }),
        'the gated row was hidden rather than removed'
      ).toHaveCount(0)

      // WHEN: the reader is at the gated section itself
      await page.goto('/design/ui-kit')

      // THEN: every gated row is part of the navigation, at both levels
      await expect(page.getByRole('link', { name: 'Tokens' })).toHaveAttribute(
        'href',
        '/design/tokens'
      )
      await expect(page.getByTestId('ui-kit-categories').getByRole('link')).toHaveCount(2)
      await expect(control()).toHaveAttribute('href', '/design/brand')

      // WHEN: the reader is one segment UNDER it — a type page inside the kit
      await page.goto('/design/ui-kit/button')

      // THEN: they are still there. The gate is the prefix rule `activeMatch`
      // already speaks, so a reader who drills into an object does not watch
      // the navigation they arrived through disappear.
      await expect(page.getByTestId('ui-kit-categories').getByRole('link')).toHaveCount(2)
      await expect(page.getByRole('link', { name: 'Tokens' })).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-SIDEBAR-DISCLOSURE-012: a sub-entry naming a list it does not have is refused at boot',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: `childrenProps` on a sub-entry that declares no `children`.
      // It decodes, it renders nothing, and the author is left believing they
      // named an element that was never emitted — the same dead-config defect
      // the disclosure-only fields are already refused for one level up.
      const boot = startServerWithSchema(
        withGroups('sidebar-orphan-children-props-app', [
          {
            label: 'System',
            items: [
              {
                label: 'Design',
                href: '/design',
                children: [
                  {
                    label: 'UI kit',
                    href: '/design/ui-kit',
                    childrenProps: { 'data-testid': 'ui-kit-categories' },
                  },
                ],
              },
            ],
          },
        ])
      )

      // THEN: the app refuses to start, naming the entry and the field
      await expect(boot).rejects.toThrow(/"UI kit".*childrenProps/s)
    }
  )

  test(
    'APP-PAGES-SIDEBAR-DISCLOSURE-013: an entry whose href declares a query is current only when the request carries it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a third level whose rows are filters of ONE page, told apart
      // only by `?category=`
      await startServerWithSchema(filterApp)

      /** Every entry the document currently marks as the reader's location. */
      const currentLabels = async (): Promise<readonly string[]> =>
        page
          .locator('#app-sidebar a[aria-current="page"]')
          .evaluateAll((nodes) => nodes.map((node) => (node.textContent ?? '').trim()))

      // ─── ONE ANSWER TO "WHERE AM I" ──────────────────
      //
      // `activeMatch: 'exact'` compares the query as well when the `href` declares one: every row
      // above resolves to the path `/kit`, and only the query tells which one the reader is on.
      //
      // `aria-current="page"` answers "where am I". Twelve simultaneous answers
      // is not a cosmetic problem: it is the one element a screen-reader user
      // relies on for that question, saying twelve different things.

      // WHEN: the reader is on the page with NO query
      await page.goto('/kit')

      // THEN — THE POSITIVE CONTROL: the query-less row that genuinely is this
      // page is marked. Without it, "no category is marked" is satisfied by a
      // sidebar that marks nothing at all.
      expect(await currentLabels(), 'the page’s own row is not marked').toContain('UI kit')

      // AND: no FILTER row claims to be the current page. None of them is —
      // the reader has not chosen a filter.
      const unfiltered = await currentLabels()
      expect(
        unfiltered.filter((label) => label === 'Interactive' || label === 'Layout'),
        'a filter row claims to be the current page while no filter is applied'
      ).toEqual([])

      // WHEN: the reader picks one filter
      await page.goto('/kit?category=interactive')

      // THEN: exactly ONE filter row is marked, and it is that one. Both halves
      // matter: marking none loses the answer, and marking both is the defect.
      const filtered = await currentLabels()
      expect(
        filtered.filter((label) => label === 'Interactive' || label === 'Layout'),
        `filter rows marked at ?category=interactive: ${filtered.join(', ')}`
      ).toEqual(['Interactive'])

      // AND — THE OTHER DIRECTION, so a rule keyed on the label rather than on
      // the query cannot pass. The sibling is marked when ITS query is the one
      // in the request.
      await page.goto('/kit?category=layout')
      const other = await currentLabels()
      expect(other.filter((label) => label === 'Interactive' || label === 'Layout')).toEqual([
        'Layout',
      ])

      // AND — THE BOUND: a query-less entry matches by path alone. The query counts only for hrefs
      // that DECLARE one.
      await page.goto('/')
      expect(await currentLabels(), 'a plain entry stopped matching by path').toContain('Home')
    }
  )

  test(
    'APP-PAGES-SIDEBAR-DISCLOSURE-017: names its parts as shadcn/ui does: the toggle beside an entry, the nested list, each nested item and each nested link name their part, in the served page and once the disclosure has mounted',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, browser, startServerWithSchema }) => {
      // GIVEN: one shut disclosure (Reports) and one open on arrival (Settings)
      await startServerWithSchema(authoredApp)

      // WHEN: the page is read as served, then live once it has mounted, and
      // the reader opens Reports
      // THEN: the toggle, the nested list, its items and its links carry
      // shadcn/ui's names in both (Reference: shadcn/ui Sidebar)
      await expectDisclosureAnatomy(page, browser)
    }
  )

  test(
    'APP-PAGES-SIDEBAR-DISCLOSURE-018: each entry a group fetches opens onto its own fetched children, the children query filled from the parent row and loaded on first expand',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: an agency whose sidebar lists every client fetched from the
      // companies table, each client opening onto its own projects
      await startServerWithSchema(clientProjectsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await executeQuery([
        "INSERT INTO companies (name) VALUES ('Acme')",
        "INSERT INTO companies (name) VALUES ('Globex')",
        "INSERT INTO projects (name, company) VALUES ('Apollo', 'Acme')",
        "INSERT INTO projects (name, company) VALUES ('Hermes', 'Acme')",
        "INSERT INTO projects (name, company) VALUES ('Zephyr', 'Globex')",
      ])
      const projectReads: string[] = []
      page.on('request', (request) => {
        if (new URL(request.url()).pathname === '/api/tables/projects/records')
          projectReads.push(request.url())
      })

      // WHEN: the agency's page loads
      await page.goto('/')
      const sidebar = page.locator('#agency-sidebar')

      // THEN: each client is a link to its own page with a named toggle beside
      // it, shut — and no project has been fetched for a list nobody opened
      await expect(sidebar.getByRole('link', { name: 'Acme' })).toHaveAttribute(
        'href',
        '/clients/Acme'
      )
      const expandAcme = sidebar.getByRole('button', { name: 'Expand Acme' })
      await expect(expandAcme).toHaveAttribute('aria-expanded', 'false')
      await expect(sidebar.getByRole('button', { name: 'Expand Globex' })).toHaveAttribute(
        'aria-expanded',
        'false'
      )
      expect(projectReads, 'projects fetched before any client was opened').toHaveLength(0)

      // WHEN: the reader opens Acme
      await expandAcme.click()

      // THEN: Acme's projects arrive as links built from the child hrefTemplate …
      await expect(sidebar.getByRole('link', { name: 'Apollo' })).toHaveAttribute(
        'href',
        '/projects/Apollo'
      )
      await expect(sidebar.getByRole('link', { name: 'Hermes' })).toBeVisible()
      // … and ONLY Acme's: the query was filled from the Acme row
      await expect(sidebar.getByRole('link', { name: 'Zephyr' })).toHaveCount(0)
      expect(projectReads).toHaveLength(1)
      expect(new URL(projectReads[0]!).searchParams.get('filter')).toBe('company:Acme')
      await expect(sidebar.getByRole('button', { name: 'Collapse Acme' })).toHaveAttribute(
        'aria-expanded',
        'true'
      )

      // WHEN: the reader opens Globex as well
      await sidebar.getByRole('button', { name: 'Expand Globex' }).click()

      // THEN: Globex lists its one project, fetched with its own row's value
      await expect(sidebar.getByRole('link', { name: 'Zephyr' })).toHaveAttribute(
        'href',
        '/projects/Zephyr'
      )
      expect(projectReads).toHaveLength(2)
      expect(new URL(projectReads[1]!).searchParams.get('filter')).toBe('company:Globex')
      // AND: Acme's list is still its own two projects
      await expect(sidebar.getByRole('link', { name: 'Apollo' })).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-SIDEBAR-DISCLOSURE-REGRESSION: a reader opens, reads and reaches a nested destination without leaving the page',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, browser, startServerWithSchema, signIn, executeQuery }) => {
      await startServerWithSchema(authoredApp)
      await page.goto('/')

      await test.step('APP-PAGES-SIDEBAR-DISCLOSURE-001: a named toggle governs a shut list', async () => {
        const toggle = page.getByRole('button', { name: 'Expand Reports' })
        await expect(toggle).toHaveAttribute('aria-expanded', 'false')
        await expect(toggle).toHaveAttribute('aria-controls', /.+/)
        await expect(page.getByRole('link', { name: 'Monthly' })).toHaveCount(0)
      })

      await test.step('APP-PAGES-SIDEBAR-DISCLOSURE-002: opening reveals the children and renames the control', async () => {
        await page.getByRole('button', { name: 'Expand Reports' }).click()
        await expect(page.getByRole('button', { name: 'Collapse Reports' })).toHaveAttribute(
          'aria-expanded',
          'true'
        )
        await expect(page.getByRole('link', { name: 'Monthly' })).toHaveAttribute(
          'href',
          '/reports/monthly'
        )
      })

      await test.step('APP-PAGES-SIDEBAR-DISCLOSURE-003: the entry label stays a link to its own page', async () => {
        await expect(page.getByRole('link', { name: 'Reports' })).toHaveAttribute(
          'href',
          '/reports'
        )
      })

      await test.step('APP-PAGES-SIDEBAR-DISCLOSURE-004: defaultExpanded starts open with the declared names', async () => {
        await expect(page.getByRole('button', { name: 'Fermer Settings' })).toHaveAttribute(
          'aria-expanded',
          'true'
        )
        await page.getByRole('button', { name: 'Fermer Settings' }).click()
        await expect(page.getByRole('button', { name: 'Ouvrir Settings' })).toBeVisible()
      })

      await test.step('APP-PAGES-SIDEBAR-DISCLOSURE-017: the toggle and the nested list carry the shadcn/ui names, served and mounted', async () => {
        await expectDisclosureAnatomy(page, browser)
      })

      await test.step('APP-PAGES-SIDEBAR-DISCLOSURE-005: a fetched list is requested on first expand only', async () => {
        await emptyAppTables(executeQuery)
        await startServerWithSchema(fetchedApp, { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await executeQuery(["INSERT INTO products (name) VALUES ('anvil')"])

        const requests: string[] = []
        page.on('request', (request) => {
          if (request.url().includes('/api/tables/products/records')) requests.push(request.url())
        })

        await page.goto('/')
        await expect(page.getByRole('button', { name: 'Expand Products' })).toBeVisible()
        expect(requests).toHaveLength(0)

        await page.getByRole('button', { name: 'Expand Products' }).click()
        await expect(page.getByRole('link', { name: 'anvil' })).toHaveAttribute(
          'href',
          '/products/anvil'
        )
        expect(requests).toHaveLength(1)
      })

      await test.step('APP-PAGES-SIDEBAR-DISCLOSURE-006: an empty and a failing list each say so', async () => {
        await page.getByRole('button', { name: 'Expand Empties' }).click()
        await expect(page.getByText('Nothing here yet.')).toBeVisible()
        await page.getByRole('button', { name: 'Expand Ghosts' }).click()
        await expect(page.getByText('That list is unavailable.')).toBeVisible()
      })

      await test.step('APP-PAGES-SIDEBAR-DISCLOSURE-007: the current section is open on arrival', async () => {
        await emptyAppTables(executeQuery)
        await startServerWithSchema(currentSectionApp)
        await page.goto('/tables/clients')
        await expect(page.getByRole('button', { name: 'Collapse Records' })).toHaveAttribute(
          'aria-expanded',
          'true'
        )
        await expect(page.getByRole('link', { name: 'Clients' })).toHaveAttribute(
          'aria-current',
          'page'
        )
        await expect(page.getByRole('button', { name: 'Expand Reports' })).toHaveAttribute(
          'aria-expanded',
          'false'
        )
      })

      await test.step('APP-PAGES-SIDEBAR-DISCLOSURE-008: an entry declaring both children and source is refused at boot', async () => {
        await expect(
          startServerWithSchema(
            withGroups('sidebar-both-children-regression-app', [
              {
                label: 'Data',
                items: [
                  {
                    label: 'Records',
                    href: '/tables',
                    children: [{ label: 'Clients', href: '/tables/clients' }],
                    source: {
                      endpoint: '/api/tables/products/records',
                      rowsKey: 'records',
                      labelKey: 'name',
                      hrefTemplate: '/tables/{name}',
                    },
                  },
                ],
              },
            ])
          )
        ).rejects.toThrow(/"Records".*both children and source/s)
      })

      await test.step('APP-PAGES-SIDEBAR-DISCLOSURE-009: a fixed toggle name is refused at boot', async () => {
        await expect(
          startServerWithSchema(
            withGroups('sidebar-fixed-toggle-name-regression-app', [
              {
                label: 'Data',
                items: [
                  {
                    label: 'Records',
                    href: '/tables',
                    children: [{ label: 'Clients', href: '/tables/clients' }],
                    expandLabel: 'Expand',
                  },
                ],
              },
            ])
          )
        ).rejects.toThrow(/expandLabel.*\{label\}/s)
      })

      await test.step('APP-PAGES-SIDEBAR-DISCLOSURE-010: a sub-entry renders its own always-open list', async () => {
        await emptyAppTables(executeQuery)
        await startServerWithSchema(nestedApp)
        await page.goto('/')
        await expect(page.getByTestId('ui-kit-categories').getByRole('link')).toHaveCount(2)
        await expect(page.getByRole('link', { name: 'Interactive' })).toHaveAttribute(
          'href',
          '/design/ui-kit?category=interactive'
        )
        await expect(page.locator('#app-sidebar button[aria-expanded]')).toHaveCount(1)
      })

      await test.step('APP-PAGES-SIDEBAR-DISCLOSURE-011: showWhen scopes an entry to its section', async () => {
        await emptyAppTables(executeQuery)
        await startServerWithSchema(scopedApp)
        await page.goto('/')
        await expect(page.getByRole('link', { name: 'Brand' })).toHaveCount(1)
        await expect(page.getByRole('link', { name: 'Tokens' })).toHaveCount(0)
        await expect(page.getByRole('link', { name: 'Interactive' })).toHaveCount(0)

        await page.goto('/design/ui-kit/button')
        await expect(page.getByRole('link', { name: 'Tokens' })).toHaveCount(1)
        await expect(page.getByTestId('ui-kit-categories').getByRole('link')).toHaveCount(2)
      })

      await test.step('APP-PAGES-SIDEBAR-DISCLOSURE-013: only the entry whose query the request carries is current', async () => {
        await emptyAppTables(executeQuery)
        await startServerWithSchema(filterApp)
        const currentLabels = async (): Promise<readonly string[]> =>
          page
            .locator('#app-sidebar a[aria-current="page"]')
            .evaluateAll((nodes) => nodes.map((node) => (node.textContent ?? '').trim()))

        await page.goto('/kit')
        expect(await currentLabels()).toContain('UI kit')
        expect(
          (await currentLabels()).filter((l) => l === 'Interactive' || l === 'Layout')
        ).toEqual([])

        await page.goto('/kit?category=layout')
        expect(
          (await currentLabels()).filter((l) => l === 'Interactive' || l === 'Layout')
        ).toEqual(['Layout'])
      })

      await test.step('APP-PAGES-SIDEBAR-DISCLOSURE-012: a sub-entry naming a list it does not have is refused', async () => {
        await expect(
          startServerWithSchema(
            withGroups('sidebar-orphan-children-props-regression-app', [
              {
                label: 'System',
                items: [
                  {
                    label: 'Design',
                    href: '/design',
                    children: [
                      {
                        label: 'UI kit',
                        href: '/design/ui-kit',
                        childrenProps: { 'data-testid': 'ui-kit-categories' },
                      },
                    ],
                  },
                ],
              },
            ])
          )
        ).rejects.toThrow(/"UI kit".*childrenProps/s)
      })

      {
        // A story starts on the page the test started on.
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        await test.step('APP-PAGES-SIDEBAR-DISCLOSURE-REGRESSION-2: a reader meets badges that survive hydration at depth, then a fetched disclosure narrowed by its own query — APP-PAGES-SIDEBAR-DISCLOSURE-014: a badge on an entry inside a disclosure survives hydration at every depth', async () => {
          await startServerWithSchema(
            {
              name: 'sidebar-nested-badge-app',
              pages: [
                {
                  id: '1',
                  name: 'home',
                  path: '/',
                  meta: { lang: 'en-US', title: 'Home', description: 'Home' },
                  components: [
                    {
                      type: 'sidebar',
                      props: { id: 'app-sidebar' },
                      groups: [
                        {
                          label: 'Design',
                          items: [
                            {
                              label: 'Design system',
                              href: '/design-system',
                              defaultExpanded: true,
                              children: [
                                { label: 'UI kit', href: '/ui-kit', badge: 'Beta' },
                                {
                                  label: 'Components',
                                  href: '/components',
                                  children: [{ label: 'Buttons', href: '/buttons', badge: 'New' }],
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
            },
            { freshDatabase: true }
          )

          await page.goto('/')
          const sidebar = page.locator('#app-sidebar')
          // Asserted AFTER hydration, deliberately: the server draws the badge and the island
          // re-renders the list, so reading the served HTML would say nothing about the list the
          // reader ends up with.
          await expect(sidebar.getByRole('link', { name: /UI kit/ })).toBeVisible()
          await expect(sidebar).toContainText('Beta')

          // AND the level-3 entry too, because the projection recurses into
          // `subItems` and would drop the badge at every level it walks.
          await expect(sidebar.getByRole('link', { name: /Buttons/ })).toBeVisible()
          await expect(sidebar).toContainText('New')
        })

        await test.step('APP-PAGES-SIDEBAR-DISCLOSURE-015: a disclosure entry’s own source query reaches the fetch, as a group’s does', async () => {
          await startServerWithSchema(
            {
              name: 'sidebar-entry-query-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] as const },
              tables: [
                {
                  name: 'projects',
                  fields: [
                    { name: 'name', type: 'single-line-text' as const },
                    { name: 'archived', type: 'checkbox' as const },
                  ],
                },
              ],
              pages: [
                {
                  id: '1',
                  name: 'home',
                  path: '/',
                  meta: { lang: 'en-US', title: 'Home', description: 'Home' },
                  components: [
                    {
                      type: 'sidebar' as const,
                      props: { id: 'app-sidebar' },
                      groups: [
                        {
                          label: 'Workspace',
                          items: [
                            {
                              label: 'Projects',
                              href: '/projects',
                              defaultExpanded: true,
                              source: {
                                endpoint: '/api/tables/projects/records',
                                rowsKey: 'records',
                                labelKey: 'name',
                                hrefTemplate: '/projects/{name}',
                                // The WIRE filter grammar, not the page-binding
                                // one: the config array spelling JSON-parses,
                                // matches no `{ and? }` structure, contributes no
                                // clause, and returns everything with no error.
                                query: {
                                  filter:
                                    '{"and":[{"field":"archived","operator":"equals","value":false}]}',
                                },
                              },
                            },
                          ],
                        },
                      ],
                    },
                  ],
                },
              ],
            },
            { adminBootstrap: ADMIN }
          )
          await executeQuery(`INSERT INTO projects (name, archived) VALUES ('Apollo', false)`)
          await executeQuery(`INSERT INTO projects (name, archived) VALUES ('Gemini', true)`)
          await signIn({ email: ADMIN.email, password: ADMIN.password })

          await page.goto('/')
          const sidebar = page.locator('#app-sidebar')
          await expect(sidebar.getByRole('link', { name: 'Apollo' })).toBeVisible()

          // The archived project is absent — the entry's query narrowed the fetch
          // the way a group's does.
          await expect(
            sidebar.getByRole('link', { name: 'Gemini' }),
            'the archived project is listed, so the entry query never reached the fetch'
          ).toHaveCount(0)
          // AND the list is not empty for an unrelated reason: a binding that
          // fetched nothing satisfies the absence above and proves nothing.
          await expect(sidebar.getByRole('link', { name: 'Apollo' })).toHaveCount(1)
        })
      }

      {
        // ── Story: APP-PAGES-SIDEBAR-DISCLOSURE-SKELETON-REGRESSION (-016)
        await test.step('APP-PAGES-SIDEBAR-DISCLOSURE-SKELETON-REGRESSION: an operator opens a slow product list and sees placeholder rows until it arrives — APP-PAGES-SIDEBAR-DISCLOSURE-016: a skeleton, then the rows', async () => {
          await startServerWithSchema(loadingDisclosureApp('skeleton'), {
            adminBootstrap: ADMIN,
            freshDatabase: true,
          })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          await executeQuery("INSERT INTO products (name) VALUES ('anvil')")
          let release!: () => void
          const gate = new Promise<void>((resolve) => {
            release = resolve
          })
          await page.route('**/api/tables/products/records**', async (route) => {
            await gate
            await route.continue()
          })
          await page.goto('/')
          await page.getByRole('button', { name: 'Expand Products' }).click()
          const skeleton = page.locator('#app-sidebar [data-sidebar="menu-skeleton"]')
          await expect(skeleton.first()).toBeVisible()
          await expect(page.locator('#app-sidebar').getByText('Loading products…')).toHaveCount(0)
          release()
          await expect(page.getByRole('link', { name: 'anvil' })).toBeVisible()
          await expect(skeleton).toHaveCount(0)
          await page.unrouteAll({ behavior: 'ignoreErrors' })
        })
      }

      await test.step('APP-PAGES-SIDEBAR-DISCLOSURE-018: each fetched entry opens onto its own fetched children, loaded on first expand', async () => {
        await startServerWithSchema(clientProjectsApp, {
          adminBootstrap: ADMIN,
          freshDatabase: true,
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await executeQuery([
          "INSERT INTO companies (name) VALUES ('Acme')",
          "INSERT INTO companies (name) VALUES ('Globex')",
          "INSERT INTO projects (name, company) VALUES ('Apollo', 'Acme')",
          "INSERT INTO projects (name, company) VALUES ('Zephyr', 'Globex')",
        ])
        const projectReads: string[] = []
        page.on('request', (request) => {
          if (new URL(request.url()).pathname === '/api/tables/projects/records')
            projectReads.push(request.url())
        })
        await page.goto('/')
        const sidebar = page.locator('#agency-sidebar')
        const expandAcme = sidebar.getByRole('button', { name: 'Expand Acme' })
        await expect(expandAcme).toHaveAttribute('aria-expanded', 'false')
        expect(projectReads).toHaveLength(0)
        await expandAcme.click()
        await expect(sidebar.getByRole('link', { name: 'Apollo' })).toHaveAttribute(
          'href',
          '/projects/Apollo'
        )
        await expect(sidebar.getByRole('link', { name: 'Zephyr' })).toHaveCount(0)
        expect(new URL(projectReads[0]!).searchParams.get('filter')).toBe('company:Acme')
      })
    }
  )

  /**
   * A badge on a nested entry survives the PROJECTION to the island.
   *
   * A disclosure's children are re-rendered by the island, so the server hands
   * them over as a payload built by `toIslandChild`
   * (`sidebar-entry.tsx`). That projection must carry `badge` beside the label, the href and the
   * rest, or an entry nested inside a disclosure would render its badge before hydration and lose
   * it the moment the chunk lands.
   *
   * `badge` lives on `sidebarEntryFields`, the bag EVERY level spreads, so it is
   * declarable at depth by design.
   *
   * That failure would be correct without JavaScript and broken with it, which is why the assertion
   * below waits for hydration rather than reading the served markup.
   */
  test(
    'APP-PAGES-SIDEBAR-DISCLOSURE-014: a badge on an entry inside a disclosure survives hydration at every depth',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a sidebar whose disclosure holds one entry with a LITERAL badge
      // and one nested a level deeper, so depth is a variable rather than an
      // assumption
      await startServerWithSchema({
        name: 'sidebar-nested-badge-app',
        pages: [
          {
            id: '1',
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Home', description: 'Home' },
            components: [
              {
                type: 'sidebar',
                props: { id: 'app-sidebar' },
                groups: [
                  {
                    label: 'Design',
                    items: [
                      {
                        label: 'Design system',
                        href: '/design-system',
                        defaultExpanded: true,
                        children: [
                          { label: 'UI kit', href: '/ui-kit', badge: 'Beta' },
                          {
                            label: 'Components',
                            href: '/components',
                            children: [{ label: 'Buttons', href: '/buttons', badge: 'New' }],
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
      })

      // WHEN: the page loads and the disclosure island hydrates
      await page.goto('/')
      const sidebar = page.locator('#app-sidebar')
      await expect(sidebar.getByRole('link', { name: /UI kit/ })).toBeVisible()

      // THEN: the level-2 entry still carries its badge. The island re-renders the list, so this is
      // asserted AFTER hydration — the served HTML alone would not show a badge lost there.
      await expect(sidebar).toContainText('Beta')

      // AND: so does the level-3 entry, because `toIslandChild` recurses into
      // `subItems` and would drop the badge at every level it walks
      await expect(sidebar.getByRole('link', { name: /Buttons/ })).toBeVisible()
      await expect(sidebar).toContainText('New')
    }
  )

  /**
   * The same `query`, one level down.
   *
   * `SidebarItemSourceSchema` spreads the SAME group source, so a disclosure
   * ENTRY that fetches its own children accepts a `query` exactly as a group does, and
   * `buildIslandProps` (`sidebar-entry.tsx`) carries it. `APP-PAGES-SIDEBAR-GROUPS-009` holds the
   * group; this is its sibling.
   *
   * The two are different call sites, so each has its own test.
   *
   * The literal below is the WIRE filter grammar (`{"and":[…]}`), not the
   * page-binding config grammar (`[{ field, operator, value }]`). Those are two
   * different vocabularies for one idea and the config one is silently ignored
   * here — it JSON-parses into a bare array, contributes no clause, and returns
   * everything with no error and nothing in the log.
   */
  test(
    'APP-PAGES-SIDEBAR-DISCLOSURE-015: a disclosure entry’s own source query reaches the fetch, as a group’s does',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, signIn }) => {
      // GIVEN: a disclosure whose CHILDREN are fetched and filtered to one row
      await startServerWithSchema(
        {
          name: 'sidebar-entry-query-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] as const },
          tables: [
            {
              name: 'projects',
              fields: [
                { name: 'name', type: 'single-line-text' as const },
                { name: 'archived', type: 'checkbox' as const },
              ],
            },
          ],
          pages: [
            {
              id: '1',
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Home', description: 'Home' },
              components: [
                {
                  type: 'sidebar' as const,
                  props: { id: 'app-sidebar' },
                  groups: [
                    {
                      label: 'Workspace',
                      items: [
                        {
                          label: 'Projects',
                          href: '/projects',
                          defaultExpanded: true,
                          source: {
                            endpoint: '/api/tables/projects/records',
                            rowsKey: 'records',
                            labelKey: 'name',
                            hrefTemplate: '/projects/{name}',
                            query: {
                              filter:
                                '{"and":[{"field":"archived","operator":"equals","value":false}]}',
                            },
                          },
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
        { adminBootstrap: ADMIN }
      )
      await executeQuery(`INSERT INTO projects (name, archived) VALUES ('Apollo', false)`)
      await executeQuery(`INSERT INTO projects (name, archived) VALUES ('Gemini', true)`)
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the page loads and the disclosure's fetched children render
      await page.goto('/')
      const sidebar = page.locator('#app-sidebar')
      await expect(sidebar.getByRole('link', { name: 'Apollo' })).toBeVisible()

      // THEN: the archived project is absent — the entry's query narrowed the
      // fetch the way a group's does
      await expect(
        sidebar.getByRole('link', { name: 'Gemini' }),
        'the archived project is listed, so the entry query never reached the fetch'
      ).toHaveCount(0)

      // AND: the list is not empty for an unrelated reason. A binding that
      // fetched nothing would satisfy the assertion above and prove nothing.
      await expect(sidebar.getByRole('link', { name: 'Apollo' })).toHaveCount(1)
    }
  )
})

// ── A skeleton while a fetched list loads
//
// A disclosure's `source` takes `loading: label | skeleton` (default `label`, the `loadingLabel`
// line -006 reads; Reference: shadcn/ui Sidebar, its SidebarMenuSkeleton). The skeleton is shadcn's
// `data-sidebar="menu-skeleton"`.

/** The products disclosure of {@link fetchedApp}, with the given loading treatment. */
const loadingDisclosureApp = (loading?: 'label' | 'skeleton') => ({
  ...fetchedApp,
  pages: [
    {
      ...fetchedApp.pages[0],
      components: [
        {
          type: 'sidebar',
          props: { id: 'app-sidebar' },
          groups: [
            {
              label: 'Data',
              items: [
                {
                  label: 'Products',
                  href: '/products',
                  source: {
                    endpoint: '/api/tables/products/records',
                    rowsKey: 'records',
                    labelKey: 'name',
                    hrefTemplate: '/products/{name}',
                    loadingLabel: 'Loading products…',
                    ...(loading ? { loading } : {}),
                  },
                },
              ],
            },
          ],
        } as unknown,
      ],
    },
  ],
})

test.describe('US-PAGES-NAVIGATION-SIDEBAR-DISCLOSURE: a skeleton while a fetched list loads', () => {
  test(
    'APP-PAGES-SIDEBAR-DISCLOSURE-016: source loading skeleton draws placeholder rows while a fetched list loads, where the default shows its loading label',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      for (const loading of ['skeleton', undefined] as const) {
        // GIVEN: A products disclosure whose endpoint is held until released
        // A fresh database per pass, or the second pass would seed a second
        // anvil and its link locator would match two rows
        await startServerWithSchema(loadingDisclosureApp(loading), {
          adminBootstrap: ADMIN,
          freshDatabase: true,
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await executeQuery("INSERT INTO products (name) VALUES ('anvil'), ('bolt')")
        let release!: () => void
        const gate = new Promise<void>((resolve) => {
          release = resolve
        })
        await page.route('**/api/tables/products/records**', async (route) => {
          await gate
          await route.continue()
        })

        // WHEN: The reader opens the disclosure
        await page.goto('/')
        await page.getByRole('button', { name: 'Expand Products' }).click()
        const skeleton = page.locator('#app-sidebar [data-sidebar="menu-skeleton"]')
        const label = page.locator('#app-sidebar').getByText('Loading products…')

        // THEN: While the rows are on their way, the list shows the chosen treatment
        if (loading === 'skeleton') {
          await expect(skeleton.first()).toBeVisible()
          await expect(label).toHaveCount(0)
        } else {
          await expect(label).toBeVisible()
          await expect(skeleton).toHaveCount(0)
        }

        // WHEN: The rows arrive
        release()

        // THEN: The placeholder gives way to the entries
        await expect(page.getByRole('link', { name: 'anvil' })).toBeVisible()
        await expect(skeleton).toHaveCount(0)
        await expect(label).toHaveCount(0)
        await page.unrouteAll({ behavior: 'ignoreErrors' })
      }
    }
  )
})
